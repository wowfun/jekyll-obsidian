# frozen_string_literal: true

require "cgi/escape"
require "commonmarker"
require "json"
require "nokogiri"
require "pathname"
require "set"
require "uri"

module JekyllObsidian
  class VaultCompiler
    COMMONMARK_PLUGINS = { syntax_highlighter: { theme: "" } }.freeze
    REMOTE_COMMONMARK_OPTIONS = {
      parse: MarkdownOptions::LOCAL.fetch(:parse),
      render: MarkdownOptions::LOCAL.fetch(:render).merge(unsafe: false),
      extension: {
        strikethrough: true,
        table: true,
        autolink: true,
        tasklist: true,
        header_ids: "",
        footnotes: true
      }
    }.freeze
    DANGEROUS_SCHEMES = %w[data file javascript vbscript].freeze
    EXTERNAL_SCHEMES = %w[http https mailto tel].freeze
    NOTE_EXTENSION = ".md"
    TRANSLATIONS_DIRECTORY = "_translations/"
    THEMES = BuiltInThemes::IDS
    FEATURE_KEYS = %w[search tags feed graph relations previews outline favorites reading_time].freeze
    COMMENT_KEYS = %w[enabled repository repository_id category category_id].freeze
    ANALYTICS_PROVIDERS = %w[cloudflare google].freeze
    CONTACT_KEYS = %w[label url].freeze
    CONTACT_HOST_ICONS = {
      "github.com" => "github",
      "linkedin.com" => "linkedin",
      "x.com" => "x",
      "twitter.com" => "x",
      "mastodon.social" => "mastodon",
      "bsky.app" => "bluesky",
      "bsky.social" => "bluesky",
      "instagram.com" => "instagram",
      "youtube.com" => "youtube",
      "youtu.be" => "youtube",
      "t.me" => "telegram",
      "telegram.me" => "telegram",
      "telegram.org" => "telegram"
    }.freeze
    NAVIGATION_BUILTINS = {
      "home" => { "order" => 0, "visible" => true }.freeze,
      "blog" => { "order" => 10, "visible" => true }.freeze,
      "docs" => { "order" => 20, "visible" => true }.freeze,
      "favorites" => { "order" => 15, "visible" => true }.freeze
    }.freeze
    PORTFOLIO_NAVIGATION_DEFAULTS = {
      "path" => "portfolio", "order" => 30, "visible" => true
    }.freeze
    NAVIGATION_OVERRIDE_KEYS = %w[label order visible].freeze
    NAVIGATION_KEYS = (NAVIGATION_BUILTINS.keys + %w[portfolio layout]).freeze
    PORTFOLIO_NAVIGATION_KEYS = (NAVIGATION_OVERRIDE_KEYS + %w[path]).freeze
    MAX_CONTACTS = 12
    GISCUS_LANGUAGES = Set.new(%w[
      ar be bg ca cs da de en eo es eu fa fr gr hbs he hu id it ja kh ko nl pl
      pt ro ru th tr uk uz vi zh-CN zh-HK zh-TW
    ]).freeze
    DEFAULT_FEATURES = {
      "search" => true, "tags" => false, "feed" => false,
      "graph" => true, "relations" => true, "previews" => true, "outline" => true, "favorites" => false, "reading_time" => true
    }.freeze
    THEME_FEATURE_DEFAULTS = {
      "minimal" => DEFAULT_FEATURES.merge("tags" => true, "feed" => true).freeze,
      "docs" => DEFAULT_FEATURES,
      "kb" => DEFAULT_FEATURES
    }.freeze
    MutableNote = Struct.new(
      :id,
      :entry,
      :properties,
      :frontmatter_links,
      :body,
      :document,
      :scanner,
      :title,
      :has_h1,
      :route,
      :occurrences,
      :base_fragment,
      :authored_text,
      :preview,
      :outline,
      :anchors,
      :updated,
      :created,
      :content_type,
      :published_at,
      :nav_order,
      :nav_exclude,
      :feature_flags,
      :topics,
      :external_document,
      keyword_init: true
    )

    Occurrence = Struct.new(
      :index,
      :source_id,
      :raw_target,
      :display,
      :kind,
      :syntax,
      :source_span,
      :scanner_token,
      :resolved_type,
      :target_id,
      :target_path,
      :fragment,
      :options,
      :anchor_id,
      :unresolved,
      :property,
      :property_index,
      :external_media,
      keyword_init: true
    )

    Topic = Struct.new(:kind, :name, :occurrence, keyword_init: true)
    Anchor = Struct.new(:kind, :id, :label, :level, :chain, keyword_init: true)
    TransclusionContext = Struct.new(:host_id, :sequence, :instances, :bytes, :host_html, keyword_init: true)
    MAX_TRANSCLUSION_DEPTH = 16
    MAX_TRANSCLUSION_INSTANCES = 256
    MAX_TRANSCLUSION_BYTES = 2 * 1024 * 1024
    MAX_IMPLICIT_MENTIONS_PER_TARGET = 30

    def self.compile(request)
      prepare(request).compile
    end

    def self.prepare(request)
      compiler = request.config.i18n.nil? ? new(request) : LocalizedCompiler.new(request)
      compiler.prepare
    end

    def self.giscus_language(locale)
      GISCUS_LANGUAGES.include?(locale.to_s) ? locale.to_s : "en"
    end

    ExpansionLimitExceeded = Class.new(StandardError)
    private_constant :ExpansionLimitExceeded

    def initialize(request, html_publication: nil, include_html_projection: true, tag_policy_resolved: false, frontmatter_cache: nil, footer_links: nil, locale: nil, graph_href: nil)
      @request = request
      @owns_frontmatter_cache = frontmatter_cache.nil?
      @frontmatter_cache = frontmatter_cache || FrontMatter::Cache.new
      @tag_policy_resolved = tag_policy_resolved
      @config = request.config
      @diagnostics = []
      @notes = {}
      @all_note_paths = Set.new
      @directory_index_paths = DeepFreeze.call({})
      @attachments = {}
      @attachment_basename_index = Hash.new { |hash, key| hash[key] = [] }
      @image_paths = {}
      @relations = []
      @projected_attachment_paths = Set.new
      @html_publication = html_publication || HtmlPublication.empty_resolution
      @provided_html_publication = html_publication
      @include_html_projection = include_html_projection
      @html_routes_by_source = {}
      @html_document_sources = Set.new
      @transclusion_selection_cache = {}
      @url_builder = nil
      @graph_href = graph_href || ->(route) { @url_builder.href(route) }
      @theme = "minimal"
      @features = THEME_FEATURE_DEFAULTS.fetch(@theme)
      @content_policy = ContentPolicy.resolve(nil).policy
      @content = @content_policy.settings
      @comments = disabled_comments_config
      @analytics = disabled_analytics_config
      @contacts = []
      @footer_links = footer_links
      @locale = locale || @config.lang
      @navigation_config = default_navigation_config
      @normalized_source_prefix = @config.source.to_s.unicode_normalize(:nfc).tr("\\", "/").sub(%r{\A\./+}, "").delete_suffix("/")
    end

    # Preparation is shared by pure compilation and the remote-input boundary.
    # It never parses Markdown or resolves body references.
    def prepare
      return self if @prepared

      @prepared = true
      validate_request
      return self if @diagnostics.any? { |item| item.code == "invalid_request" }
      load_tag_policy unless @tag_policy_resolved
      resolve_html_publication
      index_snapshot
      parse_public_notes
      establish_identities
      validate_remote_wrappers
      self
    end

    def preparation_diagnostics
      sorted_diagnostics
    end

    def remote_references
      @notes.filter_map do |path, note|
        reference = note.properties["github_markdown"]
        [path, reference] if reference
      end.to_h.freeze
    end

    def load_external_documents(documents)
      raise ArgumentError, "prepare must be called before loading external documents" unless @prepared
      raise ArgumentError, "cannot change inputs after compilation" if @result

      @notes.each do |path, note|
        next unless note.properties["github_markdown"]

        document = documents.fetch(path)

        note.external_document = document
        note.body = document.markdown
        note.entry = SnapshotEntry.new(**note.entry.to_h.merge(external_document: document))
      end
    end

    def compile(tab_memberships: nil)
      if @result
        raise ArgumentError, "cannot change tab memberships after compilation" unless tab_memberships == @compiled_tab_memberships

        return @result
      end

      @compiled_tab_memberships = DeepFreeze.call(tab_memberships&.dup)
      @result = compile_prepared(tab_memberships: tab_memberships)
    ensure
      @transclusion_selection_cache.clear
      @frontmatter_cache.clear if @owns_frontmatter_cache
    end

    private

    def compile_prepared(tab_memberships:)
      prepare
      return BuildFailure.new(diagnostics: sorted_diagnostics) if @diagnostics.any? { |item| item.code == "invalid_request" }

      @request = @request.with(tab_memberships: tab_memberships) if tab_memberships
      parse_markdown_once
      resolve_all_occurrences
      detect_embed_cycles
      render_authored_documents
      merge_content_features

      published_site = build_published_site_model

      navigation = SiteNavigation.build(
        model: published_site,
        settings: @navigation_config,
        content: @content,
        url_builder: @url_builder,
        theme: @theme,
        member_ids_by_tab_id: @request.tab_memberships,
        home_archive: @home_config["layout"] == "archive",
        favorites: @features.fetch("favorites")
      )
      @diagnostics.concat(navigation.diagnostics)
      theme_config = EffectiveThemeConfig.new(
        theme: @theme,
        locale: @locale,
        features: @features,
        content: @content,
        comments: @comments,
        analytics: @analytics,
        footer: { "contacts" => @contacts, "links" => FooterLinks.present(@footer_links, @locale) },
        navigation: navigation,
        home: @home_config,
        blog: @blog_config,
        site: @config,
        reference_time: @request.reference_time,
        url_builder: @url_builder
      )
      theme_output = BuiltInThemes.resolve(@theme).render(model: published_site, config: theme_config)
      pages = theme_output.pages
      generated_files = theme_output.shared_files + build_generated_files(pages, published_site, theme_output)
      raw_html_manifest = HtmlPublication.manifest(@html_publication) if @include_html_projection
      generated_files << raw_html_manifest if raw_html_manifest
      projected_files = build_projected_files
      projected_files += @html_publication.projected_files if @include_html_projection
      preflight_routes(pages, generated_files, projected_files, theme_output.reserved_namespaces)

      note_outputs = published_site.notes.map do |note|
        NoteOutput.new(id: note.id, title: note.title, route: note.route, properties: note.properties)
      end
      diagnostics = sorted_diagnostics
      return BuildFailure.new(diagnostics: diagnostics) if diagnostics.any? { |item| item.severity == :error }

      BuildSuccess.new(
        pages: pages.sort_by(&:route),
        generated_files: generated_files.sort_by(&:route),
        projected_files: projected_files.sort_by(&:route),
        diagnostics: diagnostics,
        relations: published_site.relations,
        notes: note_outputs,
        theme: @theme,
        features: @features,
        site_data: theme_output.site_data
      )
    rescue ExpansionLimitExceeded
      BuildFailure.new(diagnostics: sorted_diagnostics)
    end

    private

    def validate_remote_wrappers
      portfolio_path = @navigation_config.fetch("portfolio").fetch("path")
      @notes.each_value do |note|
        next unless note.properties["github_markdown"]

        unless note.id.start_with?("#{portfolio_path}/") && note.id != @directory_index_paths[portfolio_path]
          error("github_markdown_scope", "github_markdown is only supported by project wrappers below the configured portfolio path", note.id)
        end
        parsed = @frontmatter_cache.parse(note.entry.path, note.entry.bytes.to_s)
        unless parsed.body.strip.empty?
          error("github_markdown_body_conflict", "a github_markdown project wrapper must have an empty local body", note.id)
        end
      end
    end

    def validate_request
      unless @request.is_a?(BuildRequest) && @request.snapshot.is_a?(Snapshot) && @config.is_a?(BuildConfig)
        error("invalid_request", "compile expects a BuildRequest containing Snapshot and BuildConfig")
        return
      end
      error("invalid_request", "reference_time must be an explicit Time supplied by the caller") unless @request.reference_time.is_a?(Time)

      @config.to_h.each do |name, value|
        next if FrontMatter.valid_output_text?(value.to_s)

        error("invalid_config_character", "#{name} contains a character forbidden by XML 1.0")
      end
      if @config.syntax_profile != "ofm@1"
        error("unsupported_syntax_profile", "syntax_profile must be ofm@1")
      end
      resolve_theme_config
      resolve_content_config
      resolve_comments_config
      resolve_analytics_config
      resolve_contacts_config
      resolve_footer_config
      resolve_navigation_config
      resolve_output_config
      @url_builder = UrlBuilder.new(origin: @config.url, baseurl: @config.baseurl)
      error("missing_origin", "production builds require a non-empty url origin") if production? && @url_builder.origin.empty?
    rescue ArgumentError => exception
      error("invalid_url_config", exception.message)
      @url_builder = UrlBuilder.new(origin: "", baseurl: "")
    end

    def load_tag_policy
      entry = Array(@request.snapshot.entries).find do |candidate|
        candidate.is_a?(SnapshotEntry) && candidate.path == "_locale.yml" && (candidate.kind == :locale_manifest || candidate.kind == "locale_manifest")
      end
      return unless entry

      raw = begin
        TagPolicy.parse(entry.bytes)
      rescue Psych::Exception, ArgumentError => exception
        error("invalid_locale_manifest", exception.message, "_locale.yml")
        return
      end
      policy = TagPolicy.resolve(raw)
      policy.errors.each { |message| error("invalid_locale_manifest", message, "_locale.yml") }
      @config = BuildConfig.new(**@config.to_h.merge(policy.policy.transform_keys(&:to_sym)))
      @request = @request.with(config: @config)
    end

    def resolve_output_config
      @properties_config = output_options("properties", @config.properties, { "hidden" => [] })
      validate_output_option(@properties_config, "properties", "hidden", []) do |value|
        value.is_a?(Array) && value.all? { |name| FrontMatter.valid_custom_property_name?(name) } && value.uniq.length == value.length
      end
      @hidden_property_names = Set.new(@properties_config.fetch("hidden")).freeze
      @search_config = output_options("search", @config.search, {
        "mode" => "summary", "max_entries" => nil, "excerpt_length" => 240, "content_types" => []
      })
      @feed_config = output_options("feed", @config.feed, { "max_entries" => nil })
      @home_config = output_options("home", @config.home, {
        "recent_posts_limit" => 6, "layout" => "recent", "hide_tab_sources" => false, "graph" => true
      })
      @blog_config = output_options("blog", @config.blog, { "page_size" => nil, "utc_offset" => nil, "timeline_granularity" => "month", "ledger_group_by" => "year", "export_max_days" => 7, "facets" => { "source" => "source/", "topic" => "topics/" } })
      validate_output_option(@home_config, "home", "hide_tab_sources", false) { |value| value == true || value == false }
      validate_output_option(@home_config, "home", "graph", true) { |value| value == true || value == false }
      validate_output_option(@home_config, "home", "layout", "recent") { |value| %w[recent archive].include?(value) }
      validate_output_option(@blog_config, "blog", "page_size", nil) { |value| value.nil? || (value.is_a?(Integer) && value.between?(1, 100)) }
      validate_output_option(@blog_config, "blog", "utc_offset", nil) { |value| value.nil? || value.is_a?(String) && value.match?(/\A[+-](?:0\d|1[0-4]):[0-5]\d\z/) }
      validate_output_option(@blog_config, "blog", "timeline_granularity", "month") { |value| %w[month day].include?(value) }
      validate_output_option(@blog_config, "blog", "ledger_group_by", "year") { |value| %w[year day].include?(value) }
      validate_output_option(@blog_config, "blog", "export_max_days", 7) { |value| value.is_a?(Integer) && value.positive? }
      validate_output_option(@blog_config, "blog", "facets", { "source" => "source/", "topic" => "topics/" }) do |value|
        value.is_a?(Hash) && !value.empty? && value.all? { |key, prefix| key.is_a?(String) && key.match?(/\A[a-z][a-z0-9_-]*\z/) && !%w[page year month day include_tabs show_hidden].include?(key) && prefix.is_a?(String) && prefix.match?(/\A[a-z][a-z0-9_-]*\/\z/) } && value.values.uniq.length == value.length
      end
      validate_output_option(@search_config, "search", "mode", "summary") { |value| %w[full summary].include?(value) }
      if @home_config["hide_tab_sources"] && !@blog_config.fetch("facets").key?("source")
        error("invalid_output_config", "home.hide_tab_sources requires a source facet in blog.facets")
      end
      if @home_config["hide_tab_sources"] && (@theme != "minimal" || @home_config["layout"] != "archive")
        warning("ineffective_output_config", "home.hide_tab_sources only applies to the minimal theme with home.layout: archive")
      end
      validate_output_option(@search_config, "search", "content_types", []) do |value|
        value.is_a?(Array) && value.all? { |item| %w[page post doc].include?(item) }
      end
      validate_output_option(@search_config, "search", "excerpt_length", 240) { |value| value.is_a?(Integer) && value.positive? }
      [[@search_config, "search"], [@feed_config, "feed"]].each do |options, name|
        validate_output_option(options, name, "max_entries", nil) { |value| value.nil? || (value.is_a?(Integer) && value.positive?) }
      end
      validate_output_option(@home_config, "home", "recent_posts_limit", 6) { |value| value.is_a?(Integer) && value >= 0 }
    end

    def output_options(name, value, defaults)
      return defaults.dup if value.nil?
      unless value.is_a?(Hash) && value.keys.all? { |key| key.is_a?(String) }
        error("invalid_#{name}_config", "website.#{name} must be a mapping with string keys")
        return defaults.dup
      end
      (value.keys - defaults.keys).sort.each { |key| error("invalid_#{name}_config", "unknown website.#{name} setting #{key.inspect}") }
      defaults.merge(value.select { |key, _| defaults.key?(key) })
    end

    def validate_output_option(options, name, key, fallback)
      return if yield options[key]

      error("invalid_#{name}_config", "invalid website.#{name}.#{key}")
      options[key] = fallback
    end

    def resolve_html_publication
      if @provided_html_publication
        @html_routes_by_source = @html_publication.routes_by_source
        @html_document_sources = Set.new(@html_publication.document_sources)
        return
      end

      @html_publication = HtmlPublication.resolve(
        snapshot: @request.snapshot,
        mappings: @config.html,
        url_builder: @url_builder
      )
      @html_routes_by_source = @html_publication.routes_by_source
      @html_document_sources = Set.new(@html_publication.document_sources)
      @diagnostics.concat(@html_publication.diagnostics)
    end

    def resolve_theme_config
      requested = @config.theme.to_s
      requested = "minimal" if requested.empty?
      if THEMES.include?(requested)
        @theme = requested
      else
        error("invalid_theme", "theme must be one of: #{THEMES.join(', ')}")
        @theme = "minimal"
      end

      @concepts = BuiltInThemes.concepts?(@theme)
      overrides = @config.features
      unless overrides.nil? || overrides.is_a?(Hash)
        error("invalid_features", "features must be a mapping of supported feature names to YAML booleans")
        overrides = {}
      end
      overrides ||= {}
      normalized = {}
      overrides.each do |key, value|
        name = key.to_s
        unless FEATURE_KEYS.include?(name)
          error("invalid_feature", "unknown feature #{name.inspect}")
          next
        end
        unless value == true || value == false
          error("invalid_feature", "feature #{name.inspect} must be a YAML boolean")
          next
        end
        normalized[name] = value
      end
      @features = THEME_FEATURE_DEFAULTS.fetch(@theme).merge(normalized).sort.to_h.freeze
      error("invalid_feature", "favorites requires the minimal theme") if @features.fetch("favorites") && @theme != "minimal"
    end

    def resolve_comments_config
      raw = @config.comments
      if raw.nil?
        @comments = disabled_comments_config
        return
      end
      unless raw.is_a?(Hash) && raw.keys.all? { |key| key.is_a?(String) }
        error("invalid_comments", "website.comments must be a mapping with string keys")
        @comments = disabled_comments_config
        return
      end

      unknown = raw.keys - COMMENT_KEYS
      unknown.sort.each { |key| error("invalid_comments", "unknown comments setting #{key.inspect}") }
      enabled = raw.fetch("enabled", @theme == "minimal")
      unless enabled == true || enabled == false
        error("invalid_comments", "comments.enabled must be a YAML boolean")
        enabled = false
      end

      repository = raw.key?("repository") ? raw["repository"] : @config.repository
      repository = validate_comment_text("repository", repository)
      repository_id = validate_comment_text("repository_id", raw["repository_id"])
      category = validate_comment_text("category", raw["category"])
      category_id = validate_comment_text("category_id", raw["category_id"])

      repository_valid = repository&.match?(/\A[\w.-]+\/[\w.-]+\z/)
      error("invalid_comments", "comments.repository must be an owner/repository pair") if enabled && !repository_valid
      missing_provider_fields = {
        "repository_id" => repository_id,
        "category" => category,
        "category_id" => category_id
      }.filter_map { |key, value| "comments.#{key}" if value.to_s.empty? }
      configured = enabled && repository_valid && missing_provider_fields.empty?
      if enabled && repository_valid && missing_provider_fields.any?
        warning(
          "comments_unconfigured",
          "comments are enabled but Giscus setup is incomplete; missing #{missing_provider_fields.join(', ')}"
        )
      end

      @comments = CommentsConfig.new(
        enabled: enabled,
        configured: configured,
        repository: repository.to_s,
        repository_id: repository_id.to_s,
        category: category.to_s,
        category_id: category_id.to_s,
        language: self.class.giscus_language(@config.lang),
        load: configured && production?
      )
    end

    def validate_comment_text(key, value)
      return nil if value.nil?
      unless value.is_a?(String) && FrontMatter.valid_output_text?(value) && value.length <= 256
        error("invalid_comments", "comments.#{key} must be a string of at most 256 output-safe characters")
        return nil
      end

      value.strip
    end

    def disabled_comments_config
      CommentsConfig.new(
        enabled: false,
        configured: false,
        repository: "",
        repository_id: "",
        category: "",
        category_id: "",
        language: "en",
        load: false
      )
    end

    def resolve_analytics_config
      raw = @config.analytics
      return @analytics = disabled_analytics_config if raw.nil?
      unless raw.is_a?(Hash) && raw.keys.all? { |key| key.is_a?(String) }
        error("invalid_analytics", "website.analytics must be a mapping with string keys")
        return @analytics = disabled_analytics_config
      end

      provider = raw["provider"]
      unless ANALYTICS_PROVIDERS.include?(provider)
        error("invalid_analytics", "analytics.provider must be one of: #{ANALYTICS_PROVIDERS.join(', ')}")
        return @analytics = disabled_analytics_config
      end

      identifier_key = provider == "cloudflare" ? "token" : "measurement_id"
      (raw.keys - ["provider", identifier_key]).sort.each do |key|
        error("invalid_analytics", "unknown analytics setting #{key.inspect} for provider #{provider.inspect}")
      end
      value = raw[identifier_key]
      unless value.is_a?(String) && !value.empty? && value.length <= 256 &&
          value == value.strip && !value.match?(/[\s<>"']/) && FrontMatter.valid_output_text?(value)
        error("invalid_analytics", "analytics.#{identifier_key} must be a non-empty output-safe token of at most 256 characters")
        return @analytics = disabled_analytics_config
      end
      identifier = value
      if provider == "google" && !identifier.match?(/\AG-[A-Z0-9]+\z/)
        error("invalid_analytics", "analytics.measurement_id must begin with G- and contain only uppercase ASCII letters and digits")
        return @analytics = disabled_analytics_config
      end

      @analytics = AnalyticsConfig.new(provider: provider, identifier: identifier, load: production?)
    end

    def disabled_analytics_config
      AnalyticsConfig.new(provider: "", identifier: "", load: false)
    end

    def resolve_footer_config
      return unless @footer_links.nil?

      @footer_links = DeepFreeze.call(FooterLinks.resolve(@config.footer))
    rescue FooterLinks::Invalid => exception
      @footer_links = []
      error("invalid_footer", exception.message)
    end

    def resolve_contacts_config
      raw = @config.contacts
      return @contacts = [] if raw.nil?
      unless raw.is_a?(Array)
        error("invalid_contacts", "website.contacts must be a list of label and url mappings")
        return @contacts = []
      end
      error("invalid_contacts", "website.contacts supports at most #{MAX_CONTACTS} entries") if raw.length > MAX_CONTACTS

      @contacts = raw.first(MAX_CONTACTS).each_with_index.filter_map do |entry, index|
        unless entry.is_a?(Hash) && entry.keys.all? { |key| key.is_a?(String) }
          error("invalid_contacts", "contacts[#{index}] must be a mapping with string keys")
          next
        end
        unknown = entry.keys - CONTACT_KEYS
        unless unknown.empty?
          error("invalid_contacts", "unknown contacts[#{index}] setting #{unknown.sort.first.inspect}")
          next
        end

        label = contact_text(entry["label"], "contacts[#{index}].label", 64)
        url = contact_text(entry["url"], "contacts[#{index}].url", 2048)
        next unless label && url
        unless contact_url?(url)
          error("invalid_contacts", "contacts[#{index}].url must use https, mailto, or tel")
          next
        end

        contact = { "label" => label, "url" => url }
        icon = contact_icon(label, url)
        contact["icon"] = icon if icon
        contact
      end
    end

    def resolve_navigation_config
      raw = @config.navigation
      return @navigation_config = default_navigation_config if raw.nil?
      unless raw.is_a?(Hash) && raw.keys.all? { |key| key.is_a?(String) }
        error("invalid_navigation_config", "website.navigation must be a mapping with string keys")
        return @navigation_config = default_navigation_config
      end

      (raw.keys - NAVIGATION_KEYS).sort.each do |key|
        error("invalid_navigation_config", "unknown website.navigation setting #{key.inspect}")
      end

      normalized = NAVIGATION_BUILTINS.to_h do |name, defaults|
        value = if raw.key?(name)
          normalize_navigation_override(raw[name], "website.navigation.#{name}", defaults)
        else
          defaults.dup
        end
        [name, value]
      end
      normalized["portfolio"] = if raw.key?("portfolio")
        normalize_portfolio_navigation(raw["portfolio"])
      else
        PORTFOLIO_NAVIGATION_DEFAULTS.dup
      end
      layout = raw.fetch("layout", "top")
      unless %w[top sidebar].include?(layout)
        error("invalid_navigation_config", "website.navigation.layout must be top or sidebar")
        layout = "top"
      end
      normalized["layout"] = layout
      @navigation_config = DeepFreeze.call(normalized)
    end

    def default_navigation_config
      DeepFreeze.call(
        NAVIGATION_BUILTINS.transform_values(&:dup).merge(
          "portfolio" => PORTFOLIO_NAVIGATION_DEFAULTS.dup,
          "layout" => "top"
        )
      )
    end

    def normalize_portfolio_navigation(value)
      path = "website.navigation.portfolio"
      unless value.is_a?(Hash) && value.keys.all? { |key| key.is_a?(String) }
        error("invalid_navigation_config", "#{path} must be a mapping with string keys")
        return PORTFOLIO_NAVIGATION_DEFAULTS.dup
      end

      (value.keys - PORTFOLIO_NAVIGATION_KEYS).sort.each do |key|
        error("invalid_navigation_config", "unknown #{path} setting #{key.inspect}")
      end
      normalized = normalize_navigation_fields(value, path, PORTFOLIO_NAVIGATION_DEFAULTS)
      return normalized unless value.key?("path")

      folder_path = normalize_navigation_folder_path(value["path"], "#{path}.path")
      folder_path ? normalized.merge("path" => folder_path) : normalized
    end

    def normalize_navigation_override(value, path, defaults)
      unless value.is_a?(Hash) && value.keys.all? { |key| key.is_a?(String) }
        error("invalid_navigation_config", "#{path} must be a mapping with string keys")
        return defaults.dup
      end

      (value.keys - NAVIGATION_OVERRIDE_KEYS).sort.each do |key|
        error("invalid_navigation_config", "unknown #{path} setting #{key.inspect}")
      end
      normalize_navigation_fields(value, path, defaults)
    end

    def normalize_navigation_fields(value, path, defaults)
      normalized = defaults.dup
      if value.key?("label")
        label = value["label"]
        if FrontMatter.valid_output_text?(label) && !label.strip.empty?
          normalized["label"] = label
        else
          error("invalid_navigation_config", "#{path}.label must be a non-empty string containing only output-safe Unicode characters")
        end
      end
      if value.key?("order")
        order = value["order"]
        if order.is_a?(Integer)
          normalized["order"] = order
        else
          error("invalid_navigation_config", "#{path}.order must be an integer")
        end
      end
      if value.key?("visible")
        visible = value["visible"]
        if visible == true || visible == false
          normalized["visible"] = visible
        else
          error("invalid_navigation_config", "#{path}.visible must be a YAML boolean")
        end
      end
      normalized
    end

    def normalize_navigation_folder_path(value, path)
      unless FrontMatter.valid_output_text?(value)
        error("invalid_navigation_config", "#{path} must be a string")
        return nil
      end
      if value.empty? || value.start_with?("/", "\\") || value.include?("\\") || value != value.unicode_normalize(:nfc)
        error("invalid_navigation_config", "#{path} must be a normalized vault-relative POSIX directory")
        return nil
      end
      segments = value.split("/", -1)
      if segments.any? { |segment| segment.empty? || segment == "." || segment == ".." }
        error("invalid_navigation_config", "#{path} must not contain empty or traversal segments")
        return nil
      end
      value
    rescue EncodingError
      error("invalid_navigation_config", "#{path} must contain valid Unicode")
      nil
    end

    def contact_text(value, key, limit)
      unless value.is_a?(String) && !value.strip.empty? && value.length <= limit && FrontMatter.valid_output_text?(value)
        error("invalid_contacts", "#{key} must be a non-empty output-safe string of at most #{limit} characters")
        return nil
      end

      value.strip
    end

    def contact_url?(value)
      uri = URI.parse(value)
      case uri.scheme&.downcase
      when "https"
        !uri.host.to_s.empty?
      when "mailto", "tel"
        !uri.opaque.to_s.empty? && !uri.opaque.match?(/\s/)
      else
        false
      end
    rescue URI::InvalidURIError
      false
    end

    def contact_icon(label, value)
      uri = URI.parse(value)
      scheme = uri.scheme&.downcase
      return "email" if scheme == "mailto"
      return "phone" if scheme == "tel"

      host = uri.host.to_s.downcase.delete_suffix(".")
      CONTACT_HOST_ICONS.each do |domain, icon|
        return icon if host == domain || host.end_with?(".#{domain}")
      end

      normalized_label = label.downcase.strip
      return "mastodon" if normalized_label.match?(/\bmastodon\b/)
      return "rss" if normalized_label.match?(/\b(?:rss|feed|atom)\b/) || feed_url_path?(uri.path)
      return "website" if normalized_label.match?(/\A(?:website|web[ -]?site|site|homepage|home[ -]?page)\z/)

      nil
    rescue URI::InvalidURIError
      nil
    end

    def feed_url_path?(path)
      path.to_s.downcase.match?(%r{(?:\A|/)(?:feed|rss|atom)(?:\.(?:xml|rss|atom))?(?:/|\z)})
    end

    def resolve_content_config
      resolution = ContentPolicy.resolve(@config.content)
      @diagnostics.concat(resolution.diagnostics)
      @content_policy = resolution.policy
      @content = @content_policy.settings
    end

    def index_snapshot
      seen = {}
      Array(@request.snapshot&.entries).sort_by { |entry| entry.path.to_s.b }.each do |entry|
        path = validated_path(entry)
        next unless path
        next if path.start_with?(TRANSLATIONS_DIRECTORY)

        collision = path.unicode_normalize(:nfc).downcase(:fold)
        if seen.key?(collision)
          error("path_collision", "snapshot paths are equivalent under NFC/case-folding", path)
          error("route_collision", "note paths would map to equivalent public routes", path) if entry.kind.to_sym == :note
          next
        end
        seen[collision] = path

        case entry.kind.to_sym
        when :note
          unless path.end_with?(NOTE_EXTENSION)
            error("invalid_note_path", "note paths must end in .md", path)
            next
          end
          @all_note_paths << path
          parsed = @frontmatter_cache.parse(path, entry.bytes.to_s)
          @diagnostics.concat(parsed.diagnostics)
          published = @content_policy.publish?(path, parsed.properties)
          if (parsed.properties.key?("tab") || parsed.properties.key?("tabs")) && !published
            error(
              "unpublished_tab_declaration",
              "tab and tabs frontmatter are only supported on published pages",
              path
            )
          end
          next unless published
          unless FrontMatter.valid_output_text?(parsed.body)
            error("invalid_character", "public note body contains a character forbidden by XML 1.0", path)
            next
          end

          external_document = entry.external_document
          if external_document && !parsed.body.strip.empty?
            error(
              "github_markdown_body_conflict",
              "a github_markdown project wrapper must have an empty local body",
              path
            )
          end
          properties = parsed.properties
          tags = @content_policy.tags_for(path, properties["tags"])
          properties = properties.merge("tags" => tags) unless tags == Array(properties["tags"])
          @notes[path] = MutableNote.new(
            id: path,
            entry: entry,
            properties: properties,
            frontmatter_links: parsed.property_links,
            body: external_document ? external_document.markdown : parsed.body,
            occurrences: [],
            outline: [],
            feature_flags: {},
            external_document: external_document
          )
        when :attachment
          @attachments[path] = entry
          basename = File.basename(path).unicode_normalize(:nfc).downcase(:fold)
          @attachment_basename_index[basename] << path
        when :locale_manifest
          # Locale manifests are compiler metadata, never public vault assets.
        when :recommendation_manifest
          begin
            # BuildRequest snapshots can also be supplied without the filesystem adapter.
            raise ArgumentError, "recommendations must be at the vault root" unless path == Recommendations::PATH
            @recommendations = Recommendations.parse(entry.bytes.to_s)
          rescue JSON::ParserError, ArgumentError => exception
            error("invalid_recommendations", exception.message, path)
          end
        when :symlink
          error("symlink_rejected", "symlinks are not accepted in a vault snapshot", path)
        else
          error("invalid_entry_kind", "snapshot entry kind must be note, attachment, or locale_manifest", path)
        end
      end
      @directory_index_paths = DirectoryIndexes.resolve(@all_note_paths)
    end

    def parse_public_notes
      if @notes.empty?
        error("missing_public_notes", "the content directory must contain at least one public note; add publish: true to a note or configure website.content.publish_by_default", nil)
      end
    end

    def establish_identities
      @basename_index = Hash.new { |hash, key| hash[key] = [] }
      @notes.each_value do |note|
        route = note.properties["permalink"]
        if route
          route = @url_builder.validate_permalink(route)
          error("invalid_permalink", "permalink must be a concrete site path beginning and ending with /", note.id) unless route
        else
          route = @url_builder.route_for_note(note.id, directory_index: directory_index_note?(note.id))
        end
        note.route = route || @url_builder.route_for_note(note.id, directory_index: directory_index_note?(note.id))
        if root_index_note?(note.id) && note.route != "/"
          error("invalid_home_permalink", "the public root index must publish at /", note.id)
        end
        note.updated = note.properties["updated"]
        note.created = deterministic_created(note)
        if root_index_note?(note.id) && note.properties["content_type"] && note.properties["content_type"] != "page"
          error("invalid_root_content_type", "the public root index must have content_type: page", note.id)
        end
        note.content_type = effective_content_type(note)
        note.nav_order = note.properties["nav_order"]
        note.nav_exclude = note.properties["nav_exclude"] == true
        note.published_at = published_at(note)
        if note.content_type == "post" && note.published_at.nil?
          error_or_warning(
            "missing_post_date",
            "published posts require date, published, created, or Git first commit time",
            note.id,
            nil,
            fatal: production?
          )
        end
        basename = File.basename(note.id, NOTE_EXTENSION).unicode_normalize(:nfc).downcase(:fold)
        @basename_index[basename] << note.id
      end

      note_routes = {}
      @notes.each_value do |note|
        key = @url_builder.collision_key(note.route)
        if note_routes.key?(key)
          error("route_collision", "public notes map to equivalent routes", note.id)
        else
          note_routes[key] = note.id
        end
      end
    end

    def published_at(note)
      return nil unless note.content_type == "post"

      note.properties["date"] || note.properties["published"] || note.properties["created"] || note.entry.first_committed_at
    end

    def effective_content_type(note)
      return "page" if root_index_note?(note.id)

      classified = @content_policy.classify(note.id, note.properties)
      return classified unless portfolio_note?(note.id)

      explicit = note.properties["content_type"]
      if explicit && explicit != "page"
        error(
          "portfolio_content_type_conflict",
          "published notes inside the portfolio path must use content_type: page",
          note.id
        )
      end
      "page"
    end

    def portfolio_note?(note_id)
      return false unless @theme == "minimal"

      path = @navigation_config.fetch("portfolio").fetch("path")
      note_id.start_with?("#{path}/")
    end

    def directory_index_note?(note_id)
      @directory_index_paths[File.dirname(note_id)] == note_id
    end

    def root_index_note?(note_id)
      @directory_index_paths["."] == note_id
    end

    def parse_markdown_once
      @notes.values.sort_by(&:id).each do |note|
        prepared = OfmScanner.prepare(note.external_document ? "" : note.body)
        note.scanner = prepared
        merged_tags = (Array(note.properties["tags"]) + prepared.tags).uniq.sort
        note.properties = note.properties.merge("tags" => merged_tags)
        markdown = (note.external_document ? note.body : prepared.markdown).dup.force_encoding(Encoding::UTF_8)
        options = note.external_document ? REMOTE_COMMONMARK_OPTIONS : MarkdownOptions::LOCAL
        note.document = Commonmarker.parse(markdown, options: options)
        if note.external_document
          rewrite_github_markdown_urls(note)
          note.body = note.document.to_commonmark(options: { render: { width: 0 } })
        end
        note.has_h1 = note.document.any? { |node| node.type == :heading && node.header_level == 1 }
        note.title = note.properties["title"] || first_h1(note.document) || filename_title(note.id)
        build_anchor_registry(note)
        annotate_occurrences(note) unless note.external_document
        annotate_frontmatter_links(note)
        annotate_frontmatter_topics(note)
      end
    end

    def rewrite_github_markdown_urls(note)
      note.document.walk.each do |node|
        next unless %i[link image].include?(node.type)

        rewritten = github_markdown_url(note, node.url.to_s, image: node.type == :image)
        node.url = rewritten if rewritten
      end
    end

    def github_markdown_url(note, raw_url, image:)
      return raw_url if raw_url.empty? || raw_url.start_with?("#")

      uri = parse_github_markdown_uri(raw_url)
      if uri.scheme
        if image && uri.scheme.downcase != "https"
          error("invalid_github_markdown_image", "GitHub Markdown images must use HTTPS", note.id)
          return note.external_document.source_url
        end
        return raw_url
      end
      if uri.host || raw_url.start_with?("//")
        error("invalid_github_markdown_link", "protocol-relative GitHub Markdown links are not supported", note.id)
        return note.external_document.source_url
      end

      decoded = URI.decode_uri_component(uri.path.to_s)
      if decoded.include?("\\") || decoded.include?("\0")
        error("invalid_github_markdown_link", "GitHub Markdown links must use safe POSIX paths", note.id)
        return note.external_document.source_url
      end
      base = decoded.start_with?("/") ? "" : File.dirname(note.external_document.path)
      candidate = Pathname.new(File.join(base, decoded.delete_prefix("/"))).cleanpath.to_s.tr("\\", "/")
      if candidate == ".." || candidate.start_with?("../")
        error("invalid_github_markdown_link", "GitHub Markdown links must not escape the repository root", note.id)
        return note.external_document.source_url
      end

      encoded = candidate == "." ? "" : candidate.split("/").map { |part| URI.encode_uri_component(part) }.join("/")
      repository = note.external_document.repository
      commit = note.external_document.resolved_commit
      target = if image
        "https://raw.githubusercontent.com/#{repository}/#{commit}"
      else
        directory = uri.path.to_s.end_with?("/")
        "https://github.com/#{repository}/#{directory ? 'tree' : 'blob'}/#{commit}"
      end
      target = "#{target}/#{encoded}" unless encoded.empty?
      target = "#{target}?#{uri.query}" if uri.query
      target = "#{target}##{uri.fragment}" if uri.fragment
      target
    rescue URI::InvalidURIError, ArgumentError
      error("invalid_github_markdown_link", "GitHub Markdown contains an invalid relative URL", note.id)
      note.external_document.source_url
    end

    def parse_github_markdown_uri(raw_url)
      ascii_url = if raw_url.ascii_only?
        raw_url
      else
        raw_url.gsub(/[^\x00-\x7F]/) do |character|
          character.bytes.map { |byte| format("%%%02X", byte) }.join
        end
      end
      URI.parse(ascii_url)
    end

    def build_anchor_registry(note)
      used_heading_ids = Hash.new(0)
      identifiers = {}
      heading_stack = []
      anchors = []
      outline = []

      note.document.select { |node| node.type == :heading }.each do |heading|
        label = plain_node_text(heading).strip
        level = heading.header_level
        heading_stack.pop while heading_stack.last && heading_stack.last.fetch(:level) >= level
        chain = heading_stack.map { |item| item.fetch(:label) } + [label]
        base = @url_builder.slug(label)
        used_heading_ids[base] += 1
        duplicate_number = note.external_document ? used_heading_ids[base] - 1 : used_heading_ids[base]
        identifier = used_heading_ids[base] == 1 ? base : "#{base}-#{duplicate_number}"
        anchor = Anchor.new(kind: :heading, id: identifier, label: label, level: level, chain: chain)
        anchors << anchor
        identifiers[identifier] = anchor
        outline << { "id" => identifier, "label" => label, "level" => level }
        heading_stack << { level: level, label: label }
      end

      note.scanner.block_ids.each do |identifier, line_number|
        if identifiers.key?(identifier)
          error(
            "anchor_collision",
            "block ID collides with an existing heading or block anchor",
            note.id,
            SourceSpan.new(start_line: line_number, start_column: 1, end_line: line_number, end_column: 1)
          )
          next
        end

        anchor = Anchor.new(kind: :block, id: identifier, label: identifier, level: nil, chain: nil)
        anchors << anchor
        identifiers[identifier] = anchor
      end

      note.anchors = anchors
      note.outline = outline
    end

    def annotate_occurrences(note)
      note.scanner.embeds.each do |embed|
        note.occurrences << Occurrence.new(
          index: note.occurrences.length,
          source_id: note.id,
          raw_target: embed.target,
          display: nil,
          kind: :embed,
          syntax: :ofm_embed,
          source_span: embed.source_span,
          scanner_token: embed.token
        )
      end

      note.scanner.iframes.each do |iframe|
        descriptor = ExternalMedia.resolve_iframe(iframe.html, closed: iframe.closed)
        note.occurrences << Occurrence.new(
          index: note.occurrences.length,
          source_id: note.id,
          raw_target: descriptor.source_url,
          display: descriptor.title,
          kind: :embed,
          syntax: :html_iframe,
          source_span: iframe.source_span,
          scanner_token: iframe.token,
          resolved_type: :external_media,
          external_media: descriptor
        )
      rescue ExternalMedia::Invalid => exception
        error("invalid_external_media", exception.message, note.id, iframe.source_span)
      end

      note.scanner.wikilinks.each do |link|
        note.occurrences << Occurrence.new(
          index: note.occurrences.length,
          source_id: note.id,
          raw_target: link.target,
          display: link.display,
          kind: :link,
          syntax: :wikilink,
          source_span: link.source_span,
          scanner_token: link.token
        )
      end

      note.document.walk do |node|
        case node.type
        when :link, :image
          raw_url = node.url.to_s
          next if raw_url.empty?
          if external_url?(raw_url, note.id, source_span(node.source_position), media: node.type == :image)
            annotate_external_media(note, node, raw_url) if node.type == :image
            next
          end

          display = plain_node_text(node)
          options = {}
          if node.type == :image && (dimension = display.match(/\A(.*)\|(\d+(?:x\d+)?)\z/m))
            display = dimension[1]
            width, height = dimension[2].split("x", 2)
            options["width"] = width.to_i
            options["height"] = height.to_i if height
          end

          occurrence = Occurrence.new(
            index: note.occurrences.length,
            source_id: note.id,
            raw_target: raw_url,
            display: display,
            kind: node.type == :image ? :embed : :link,
            syntax: node.type == :image ? :markdown_image : :markdown_link,
            options: options,
            source_span: source_span(node.source_position)
          )
          note.occurrences << occurrence
          node.url = token_url(note, occurrence.index)
        end
      end
    end

    def annotate_external_media(note, node, raw_url)
      descriptor = ExternalMedia.resolve(raw_url)
      return unless descriptor

      if descriptor.kind != :image && node.parent&.type != :paragraph
        error(
          "invalid_external_media",
          "block external media must use a standalone Markdown image",
          note.id,
          source_span(node.source_position)
        )
        return
      end

      display = plain_node_text(node)
      options = {}
      if descriptor.kind == :image
        display, options = external_image_display(display)
      end
      occurrence = Occurrence.new(
        index: note.occurrences.length,
        source_id: note.id,
        raw_target: raw_url,
        display: display,
        kind: :embed,
        syntax: :markdown_image,
        source_span: source_span(node.source_position),
        resolved_type: :external_media,
        options: options,
        external_media: descriptor
      )
      note.occurrences << occurrence
      node.url = token_url(note, occurrence.index)
    rescue ExternalMedia::Invalid => exception
      error("invalid_external_media", exception.message, note.id, source_span(node.source_position))
    end

    def external_image_display(display)
      if (dimension = display.match(/\A(\d+)(?:x(\d+))?\z/))
        return ["", { "width" => dimension[1].to_i, "height" => dimension[2]&.to_i }.compact]
      end
      if (dimension = display.match(/\A(.*)\|(\d+)(?:x(\d+))?\z/m))
        return [dimension[1], { "width" => dimension[2].to_i, "height" => dimension[3]&.to_i }.compact]
      end

      [display, {}]
    end

    def annotate_frontmatter_topics(note)
      note.topics = Array(note.properties["tags"]).map do |tag|
        Topic.new(kind: "tag", name: tag)
      end

      { "author" => "author", "categories" => "category" }.each do |property, kind|
        Array(note.properties[property]).each do |value|
          link = FrontMatter.parse_wiki_link(value)
          unless link
            note.topics << Topic.new(kind: kind, name: value)
            next
          end
          target, display = link

          occurrence = Occurrence.new(
            index: note.occurrences.length,
            source_id: note.id,
            raw_target: target,
            display: display,
            kind: :link,
            syntax: :frontmatter_topic,
            property: property
          )
          note.occurrences << occurrence
          note.topics << Topic.new(kind: kind, occurrence: occurrence)
        end
      end
    end

    def annotate_frontmatter_links(note)
      Array(note.frontmatter_links).each do |link|
        note.occurrences << Occurrence.new(
          index: note.occurrences.length,
          source_id: note.id,
          raw_target: link.target,
          display: link.display,
          kind: :link,
          syntax: :frontmatter_property,
          source_span: link.source_span,
          property: link.property,
          property_index: link.index
        )
      end
    end

    def resolve_all_occurrences
      @notes.values.sort_by(&:id).each do |note|
        note.occurrences.each do |occurrence|
          resolve_occurrence(note, occurrence) unless occurrence.resolved_type == :external_media
          if occurrence.resolved_type == :note && !(occurrence.property == "related" && occurrence.unresolved)
            @relations << Relation.new(
              source_id: note.id,
              target_id: occurrence.target_id,
              kind: occurrence.kind,
              fragment: occurrence.fragment,
              source_span: occurrence.source_span,
              property: occurrence.property
            )
          elsif occurrence.resolved_type == :attachment
            @projected_attachment_paths << occurrence.target_path
          end
        end

        image = note.properties["image"]
        next unless image

        resolved, ambiguous = resolve_attachment_path(note.id, image)
        if ambiguous
          error_or_warning("ambiguous_attachment", "image property matches more than one attachment", note.id, nil, fatal: production?)
        elsif resolved && MediaPolicy.kind(resolved) == :image
          @projected_attachment_paths << resolved unless @html_routes_by_source.key?(resolved)
          @image_paths[note.id] = resolved
        else
          error_or_warning("missing_image_property", "image property does not resolve to an attachment", note.id, nil, fatal: production?)
        end
      end
    end

    def resolve_occurrence(note, occurrence)
      begin
        target_text, fragment, options = split_target(
          occurrence.raw_target, occurrence.kind,
          parse_size: !%i[markdown_image markdown_link].include?(occurrence.syntax)
        )
      rescue ExternalMedia::Invalid => exception
        occurrence.unresolved = true
        error("invalid_pdf_options", exception.message, note.id, occurrence.source_span)
        return
      end
      occurrence.fragment = fragment
      occurrence.options = (occurrence.options || {}).merge(options)

      if target_text.empty?
        if occurrence.property == "related"
          occurrence.unresolved = true
          error_or_warning(
            "related_self_reference",
            "related must not link a note to itself",
            note.id,
            occurrence.source_span,
            fatal: production?,
            property: occurrence.property
          )
          return
        end
        occurrence.resolved_type = :note
        occurrence.target_id = note.id
        resolve_occurrence_fragment(note, occurrence)
        return
      end

      if local_target_escapes_vault?(note.id, target_text)
        occurrence.unresolved = true
        error_or_warning(
          "path_escape",
          "local target escapes the vault root",
          note.id,
          occurrence.source_span,
          fatal: production?,
          property: occurrence.property
        )
        return
      end

      note_target, ambiguous = resolve_note_path(note.id, target_text)
      if ambiguous
        occurrence.unresolved = true
        code = "ambiguous_target"
        if production?
          error(code, "target is ambiguous", note.id, occurrence.source_span, property: occurrence.property)
        else
          warning(
            code,
            "target is ambiguous; rendered as a placeholder",
            note.id,
            occurrence.source_span,
            property: occurrence.property
          )
        end
        return
      end

      if note_target
        occurrence.resolved_type = :note
        occurrence.target_id = note_target
        if occurrence.property == "related" && note_target == note.id
          occurrence.unresolved = true
          error_or_warning(
            "related_self_reference",
            "related must not link a note to itself",
            note.id,
            occurrence.source_span,
            fatal: production?,
            property: occurrence.property
          )
          return
        end
        resolve_occurrence_fragment(@notes.fetch(note_target), occurrence)
        return
      end

      if %i[frontmatter_property frontmatter_topic].include?(occurrence.syntax)
        occurrence.unresolved = true
        if occurrence.property == "related"
          error_or_warning(
            "unresolved_related",
            "related wiki link target is missing or not a public note",
            note.id,
            occurrence.source_span,
            fatal: production?,
            property: occurrence.property
          )
        else
          warning(
            "unresolved_property_link",
            "#{occurrence.property} wiki link target is missing or not a public note",
            note.id,
            occurrence.source_span,
            property: occurrence.property
          )
        end
        return
      end

      attachment_target, ambiguous_attachment = resolve_attachment_path(note.id, target_text)
      if ambiguous_attachment
        occurrence.unresolved = true
        error_or_warning(
          "ambiguous_attachment",
          "attachment target is ambiguous",
          note.id,
          occurrence.source_span,
          fatal: production?
        )
        return
      end

      if attachment_target
        if @html_routes_by_source.key?(attachment_target)
          if occurrence.kind == :embed && @html_document_sources.include?(attachment_target)
            occurrence.unresolved = true
            error(
              "html_embed_unsupported",
              "raw HTML can only be linked as an independent page",
              note.id,
              occurrence.source_span
            )
          elsif occurrence.kind == :embed && !MediaPolicy.kind(attachment_target)
            occurrence.unresolved = true
            error(
              "unsupported_attachment",
              "mapped bundle file type is not supported for embedding",
              note.id,
              occurrence.source_span
            )
          else
            occurrence.resolved_type = :projected_file
            occurrence.target_path = attachment_target
          end
          return
        end
        unless MediaPolicy.kind(attachment_target)
          occurrence.unresolved = true
          error(
            "unsupported_attachment",
            "attachment type is not supported for publication",
            note.id,
            occurrence.source_span
          )
          return
        end
        occurrence.resolved_type = :attachment
        occurrence.target_path = attachment_target
        return
      end

      occurrence.unresolved = true
      if occurrence.kind == :embed
        error_or_warning("missing_embed", "embed target is missing or not public", note.id, occurrence.source_span, fatal: production?)
      else
        warning("unresolved_link", "link target is missing or not public", note.id, occurrence.source_span)
      end
    end

    def resolve_occurrence_fragment(target_note, occurrence)
      fragment = occurrence.fragment
      return unless fragment && !fragment.empty?

      anchor = find_fragment_anchor(target_note, fragment)
      if anchor
        occurrence.anchor_id = anchor.id
        return
      end

      occurrence.unresolved = true
      if occurrence.kind == :embed
        error_or_warning(
          "missing_embed_fragment",
          "embed fragment does not exist in the public target",
          occurrence.source_id,
          occurrence.source_span,
          fatal: production?,
          property: occurrence.property
        )
      elsif occurrence.property == "related"
        error_or_warning(
          "unresolved_related_fragment",
          "related wiki link fragment does not exist in the public target",
          occurrence.source_id,
          occurrence.source_span,
          fatal: production?,
          property: occurrence.property
        )
      else
        warning(
          "unresolved_fragment",
          "link fragment does not exist in the public target; rendered as unresolved",
          occurrence.source_id,
          occurrence.source_span,
          property: occurrence.property
        )
      end
    end

    def find_fragment_anchor(note, raw_fragment)
      @fragment_anchor_indexes ||= {}
      index = @fragment_anchor_indexes[note.id] ||= begin
        headings, blocks, chains = {}, {}, {}
        Array(note.anchors).each do |anchor|
          if anchor.kind == :block
            blocks[anchor.id] ||= anchor
          elsif anchor.kind == :heading
            headings[anchor.id] ||= anchor
            chain = anchor.chain.map { |label| @url_builder.slug(label) }
            (1..chain.length).each { |length| chains[chain.last(length)] ||= anchor }
          end
        end
        { headings: headings, blocks: blocks, chains: chains }
      end
      fragment = safe_decode(raw_fragment).unicode_normalize(:nfc)
      if fragment.start_with?("^")
        identifier = fragment.delete_prefix("^")
        return index.fetch(:blocks)[identifier]
      end

      direct = fragment
      by_id = index.fetch(:headings)[direct]
      return by_id if by_id

      chain = fragment.split("#").map(&:strip).reject(&:empty?).map { |label| @url_builder.slug(label) }
      return nil if chain.empty?

      index.fetch(:chains)[chain]
    end

    def detect_embed_cycles
      graph = Hash.new { |hash, key| hash[key] = [] }
      @relations.each do |relation|
        graph[relation.source_id] << relation.target_id if relation.kind == :embed
      end
      graph.each_value(&:sort!)

      state = {}
      @notes.keys.sort.each do |root|
        next if state[root] == :done

        path = [root]
        state[root] = :visiting
        frames = [[root, 0]]
        until frames.empty?
          id, index = frames.last
          target = graph[id][index]
          unless target
            state[id] = :done
            frames.pop
            path.pop
            next
          end
          frames.last[1] += 1
          next if state[target] == :done
          if state[target] == :visiting
            cycle = path.drop_while { |candidate| candidate != target } + [target]
            error_or_warning("embed_cycle", "embed cycle detected: #{cycle.join(" -> ")}", target, nil, fatal: production?)
            next
          end

          state[target] = :visiting
          path << target
          frames << [target, 0]
        end
      end
    end

    def render_authored_documents
      @notes.values.sort_by(&:id).each do |note|
        options = note.external_document ? REMOTE_COMMONMARK_OPTIONS : MarkdownOptions::LOCAL
        html = note.document.to_html(options: options, plugins: { syntax_highlighter: nil })
        fragment = Nokogiri::HTML5.fragment(html)
        bind_occurrence_nodes(note, fragment)
        normalize_document(note, fragment)
        note.base_fragment = fragment

        note.authored_text = visible_text(fragment)
        note.preview = truncate(note.properties["description"] || note.authored_text, 240)
        note.feature_flags = {
          "math" => !fragment.css("[data-math-style], .math, math").empty?,
          "mermaid" => !fragment.css("pre code.language-mermaid").empty?
        }
      end
    end

    def compute_corpus_only_flags
      source_globs = @content.fetch("corpus_only_globs")
      workspace_globs = Array(@config.workspace_corpus_only_globs)
      root_source = @normalized_source_prefix.empty? || @normalized_source_prefix == "."
      @notes.values.to_h do |note|
        workspace_path = root_source ? note.id : "#{@normalized_source_prefix}/#{note.id}"
        flag = note.properties["corpus_only"] == true ||
          matches_corpus_glob?(note.id, source_globs) ||
          matches_corpus_glob?(workspace_path, workspace_globs)
        [note.id, flag]
      end
    end

    def matches_corpus_glob?(path, patterns)
      patterns.any? { |pattern| File.fnmatch?(pattern, path, File::FNM_PATHNAME | File::FNM_EXTGLOB) }
    end

    def build_public_auto_linker(corpus_only_flags)
      lexicon = @notes.each_with_object({}) do |(id, note), entries|
        next if corpus_only_flags.fetch(id)

        entries[id] = { "aliases" => note.properties["aliases"], "route_href" => @url_builder.href(note.route) }
      end
      AutoLinker.new(lexicon)
    end

    def explicit_body_targets_for(note)
      note.occurrences.filter_map do |occ|
        next if %i[frontmatter_property frontmatter_topic].include?(occ.syntax)
        next unless occ.resolved_type == :note && !occ.unresolved

        occ.target_id
      end.uniq
    end

    def finalize_implicit_mention_cards(mentions_by_target)
      mentions_by_target.transform_values do |by_source|
        by_source.map do |source_id, info|
          src = @notes.fetch(source_id)
          {
            "id" => src.id,
            "title" => src.title,
            "url" => @url_builder.href(src.route),
            "count" => info.fetch(:count),
            "snippet" => info.fetch(:snippet)
          }
        end.sort_by { |card| [-card.fetch("count"), card.fetch("id")] }.first(MAX_IMPLICIT_MENTIONS_PER_TARGET)
      end
    end

    def merge_content_features
      content_features = {
        "math" => @notes.values.any? { |note| note.feature_flags["math"] },
        "mermaid" => @notes.values.any? { |note| note.feature_flags["mermaid"] }
      }
      @features = @features.merge(content_features).sort.to_h.freeze
    end

    def bind_occurrence_nodes(note, fragment)
      nodes = {}
      fragment.css("a, img, website-ofm-embed, website-ofm-iframe").each do |node|
        keys = case node.name
        when "a"
          [[:wikilink, node["data-website-wikilink-token"]], [:markdown_link, node["href"]]]
        when "img"
          [[:markdown_image, node["src"]]]
        when "website-ofm-embed"
          [[:ofm_embed, node["data-token"]]]
        when "website-ofm-iframe"
          [[:html_iframe, node["data-token"]]]
        end
        keys.each { |key| nodes[key] ||= node if key.last }
      end
      note.occurrences.each do |occurrence|
        token = case occurrence.syntax
        when :markdown_link, :markdown_image then token_url(note, occurrence.index)
        when :wikilink, :ofm_embed, :html_iframe then occurrence.scanner_token
        else next # Frontmatter references have no rendered token.
        end
        node = nodes[[occurrence.syntax, token.to_s]]
        next unless node

        node.remove_attribute("data-website-wikilink-token") if occurrence.syntax == :wikilink
        transform_reference_node(note, occurrence, node)
      end
      promote_embed_placeholders(fragment)
    end

    def promote_embed_placeholders(fragment)
      fragment.css("p").to_a.each do |paragraph|
        next unless paragraph.children.any? { |child| block_embed_node?(child) }

        replacement = Nokogiri::HTML5.fragment("")
        inline = new_paragraph_like(paragraph)
        discard_break = false
        paragraph.children.to_a.each do |child|
          if block_embed_node?(child)
            replacement.add_child(inline) if meaningful_paragraph?(inline)
            inline = new_paragraph_like(paragraph)
            replacement.add_child(child.unlink)
            discard_break = true
          elsif discard_break && (child.name == "br" || (child.text? && child.text.strip.empty?))
            child.unlink
          else
            discard_break = false
            inline.add_child(child.unlink)
          end
        end
        replacement.add_child(inline) if meaningful_paragraph?(inline)
        paragraph.replace(replacement)
      end
      fragment.css("p").each { |paragraph| paragraph.remove unless meaningful_paragraph?(paragraph) }
    end

    def block_embed_node?(node)
      return false unless node.element?
      return true if node.name == "website-embed"

      classes = node["class"].to_s.split
      classes.any? do |name|
        %w[website-external-player website-external-video website-external-frame website-tweet].include?(name)
      end
    end

    def new_paragraph_like(source)
      paragraph = Nokogiri::XML::Node.new("p", source.document)
      source.attribute_nodes.each { |attribute| paragraph[attribute.name] = attribute.value }
      paragraph
    end

    def meaningful_paragraph?(paragraph)
      paragraph.children.any? { |child| child.element? || child.text.strip != "" }
    end

    def transform_reference_node(note, occurrence, node)
      if occurrence.unresolved
        replacement = Nokogiri::XML::Node.new("span", node.document)
        replacement["class"] = occurrence.kind == :embed ? "website-embed website-embed--unresolved website-unresolved" : "website-link website-link--unresolved website-unresolved"
        replacement["role"] = "status"
        replacement.content = occurrence.display || occurrence.raw_target
        node.replace(replacement)
        return
      end

      if occurrence.resolved_type == :note
        target = @notes.fetch(occurrence.target_id)
        href = occurrence_href(target.route, occurrence)
        if occurrence.kind == :embed
          placeholder = Nokogiri::XML::Node.new("website-embed", node.document)
          placeholder["data-source-id"] = target.id
          placeholder["data-fragment"] = occurrence.fragment.to_s
          placeholder["data-anchor-id"] = occurrence.anchor_id.to_s if occurrence.anchor_id
          placeholder["data-href"] = href
          node.replace(placeholder)
        else
          node.name = "a"
          node["href"] = href
          node["class"] = [node["class"], "website-link"].compact.join(" ")
          node["data-note-id"] = target.id
        end
      elsif occurrence.resolved_type == :attachment
        transform_attachment_node(occurrence, node)
      elsif occurrence.resolved_type == :projected_file
        transform_projected_file_node(occurrence, node)
      elsif occurrence.resolved_type == :external_media
        transform_external_media_node(occurrence, node)
      end
    end

    def transform_external_media_node(occurrence, node)
      descriptor = occurrence.external_media
      if descriptor.kind != :image && node.parent&.name != "p"
        error(
          "invalid_external_media",
          "block external media must use a standalone Markdown image",
          occurrence.source_id,
          occurrence.source_span
        )
        return
      end

      replacement = case descriptor.kind
      when :image
        image_node(node.document, occurrence, descriptor.source_url)
      when :direct_video
        external_av_node(node.document, descriptor, occurrence.display, "video")
      when :direct_audio
        external_av_node(node.document, descriptor, occurrence.display, "audio")
      when :pdf
        external_pdf_node(node.document, descriptor, occurrence.display)
      when :player
        external_player_node(node.document, descriptor, occurrence.display)
      when :web_frame
        external_web_frame_node(node.document, descriptor)
      when :tweet
        tweet_node(node.document, descriptor)
      else
        raise "unsupported external media descriptor: #{descriptor.kind.inspect}"
      end
      node.replace(replacement)
    end

    def transform_projected_file_node(occurrence, node)
      route = @html_routes_by_source.fetch(occurrence.target_path)
      if occurrence.kind == :embed
        transform_attachment_node(occurrence, node, route: route)
        return
      end

      node.name = "a"
      node["href"] = @url_builder.href(route)
      node["class"] = [node["class"], "website-link"].compact.join(" ")
    end

    def transform_attachment_node(occurrence, node, route: nil)
      entry = @attachments.fetch(occurrence.target_path)
      route ||= @url_builder.attachment_route(occurrence.target_path)
      href = @url_builder.href(route)

      kind = MediaPolicy.kind(occurrence.target_path)
      media_type = MediaPolicy.media_type(occurrence.target_path, fallback: entry.media_type)
      replacement = if occurrence.kind == :link || kind == :download
        download_card(node.document, occurrence.target_path, href, media_type)
      elsif kind == :image
        image_node(node.document, occurrence, href)
      elsif kind == :audio
        media_node(node.document, "audio", href, media_type)
      elsif kind == :video
        media_node(node.document, "video", href, media_type)
      elsif kind == :pdf
        pdf_node(node.document, occurrence, href)
      else
        unresolved_attachment_node(node.document, occurrence.target_path)
      end
      node.replace(replacement)
    end

    def normalize_document(note, fragment)
      fragment.xpath(".//comment()").remove
      assign_heading_ids(note, fragment)
      assign_block_ids(note, fragment)
      annotate_task_states(note, fragment)
      annotate_code_blocks(note, fragment)
      transform_callouts(fragment)
      fragment.css("img").each { |image| image["data-website-image"] = "true" }
      fragment.css("pre code.language-mermaid").each { |node| node.parent["data-website-mermaid"] = "true" }
      fragment.css("a[href]").each do |link|
        next unless link["href"].match?(%r{\Ahttps?://}i)

        link["rel"] = "noopener noreferrer"
      end
      fragment.css("[data-sourcepos]").remove_attr("data-sourcepos")
    end

    def assign_heading_ids(note, fragment)
      headings = note.anchors.select { |anchor| anchor.kind == :heading }
      source_headings = note.document.select { |node| node.type == :heading }
      rendered = {}
      fragment.css("h1[data-sourcepos], h2[data-sourcepos], h3[data-sourcepos], h4[data-sourcepos], h5[data-sourcepos], h6[data-sourcepos]").each do |heading|
        rendered[[heading.name, heading["data-sourcepos"]]] ||= heading
      end
      headings.zip(source_headings).each do |anchor, source|
        heading = rendered[["h#{anchor.level}", sourcepos_value(source.source_position)]]
        next unless heading

        heading["id"] = anchor.id
        heading.css("a.anchor").each do |permalink|
          permalink["href"] = "##{anchor.id}"
          label = permalink["data-heading-content"] || anchor.label
          permalink["aria-label"] = "Link to heading '#{label}'"
        end
      end
    end

    def assign_block_ids(note, fragment)
      block_ids = note.anchors.select { |anchor| anchor.kind == :block }.map(&:id)
      fragment.css("[data-website-block-id]").each do |marker|
        parent = marker.parent
        identifier = marker["data-website-block-id"]
        if parent&.element? && block_ids.include?(identifier)
          standalone = parent.children.all? do |child|
            child == marker || (child.text? && child.text.strip.empty?)
          end
          previous = parent.previous_element if standalone
          if previous
            if previous["id"].to_s.empty?
              previous["id"] = identifier
            else
              # A heading already owns its public heading ID. Preserve it and
              # place a second scroll target immediately before the block;
              # overwriting the heading ID would break its outline and links.
              anchor = Nokogiri::XML::Node.new("span", previous.document)
              anchor["id"] = identifier
              anchor["class"] = "website-block-anchor"
              anchor["aria-hidden"] = "true"
              previous.add_previous_sibling(anchor)
            end
            parent.remove
          else
            parent["id"] = identifier
          end
        end
        marker.remove
      end
    end

    def annotate_task_states(note, fragment)
      lines = note.scanner.markdown.lines
      fragment.css("li.task-list-item[data-sourcepos]").each do |item|
        position = parse_sourcepos_value(item["data-sourcepos"])
        line = lines.fetch(position.fetch(:start_line) - 1, "")
        source = line[(position.fetch(:start_column) - 1)..].to_s
        match = source.match(/\A(?:[-+*]|\d+[.)])\s+\[([^\]\r\n])\](?=\s|$)/)
        next unless match

        state = match[1]
        input = item.at_css("input.task-list-item-checkbox")
        next unless input
        item["data-task"] = state
        input["data-task"] = state
        input["aria-label"] = "Task state: #{task_state_label(state)}"
        input.remove_attribute("checked") unless state.match?(/\A[xX]\z/)
      end
    end

    def task_state_label(state)
      {
        " " => "open",
        "x" => "completed",
        "X" => "completed",
        "?" => "question",
        "/" => "in progress",
        "-" => "cancelled"
      }.fetch(state, state)
    end

    def transform_callouts(fragment)
      fragment.css("blockquote[data-sourcepos]").to_a.reverse_each do |blockquote|
        first = blockquote.at_css("p")
        next unless first

        text_node = first.xpath(".//text()").first
        next unless text_node
        match = text_node.text.match(/\A\s*\[!([a-z0-9_-]+)\]([+-])?\s*([^\n]*)/i)
        next unless match

        type = match[1].downcase.gsub(/[^a-z0-9_-]/, "")
        fold = match[2]
        title = match[3].to_s.strip
        title = type.tr("-_", " ").split.map(&:capitalize).join(" ") if title.empty?
        text_node.content = text_node.text.sub(match[0], "").sub(/\A\s+/, "")

        wrapper = Nokogiri::XML::Node.new(fold ? "details" : "aside", blockquote.document)
        wrapper["class"] = "website-callout website-callout--#{type} callout"
        wrapper["data-callout"] = type
        wrapper["role"] = "note" unless fold
        wrapper["open"] = "open" if fold == "+"
        transfer_replacement_identity(blockquote, wrapper)
        header = Nokogiri::XML::Node.new(fold ? "summary" : "header", blockquote.document)
        header["class"] = "website-callout__title callout__title"
        header.content = title
        wrapper.add_child(header)
        content = Nokogiri::XML::Node.new("div", blockquote.document)
        content["class"] = "website-callout__content callout__content"
        blockquote.children.to_a.each { |child| content.add_child(child.unlink) }
        content.css("p").first.remove if content.css("p").first&.text.to_s.strip.empty?
        first_paragraph = content.css("p").first
        first_paragraph.children.first.remove if first_paragraph&.children&.first&.name == "br"
        wrapper.add_child(content) unless content.children.empty?
        blockquote.replace(wrapper)
      end
    end

    def annotate_code_blocks(note, fragment)
      blocks = fragment.css("pre[data-sourcepos]").group_by { |node| node["data-sourcepos"] }
      options = note.external_document ? REMOTE_COMMONMARK_OPTIONS : MarkdownOptions::LOCAL
      note.document.walk.each do |source|
        next unless source.type == :code_block

        candidates = blocks.fetch(sourcepos_value(source.source_position), [])
        unless candidates.one?
          error("ambiguous_code_source", "cannot uniquely locate a rendered code block; authored HTML must not reuse its data-sourcepos attribute", note.entry.path, source_span(source.source_position))
          next
        end
        pre = candidates.first

        # Highlight the subtree only after associating it with the source AST.
        # No sentinel strings ever enter authored code or the Markdown export.
        highlighted = Nokogiri::HTML5.fragment(source.to_html(options: options, plugins: COMMONMARK_PLUGINS)).at_css("pre")
        pre.children = highlighted.children
        pre["class"] = highlighted["class"] if highlighted["class"]
        language = source.fence_info.to_s.split.first.to_s.downcase.gsub(/[^a-z0-9_+-]/, "")
        next if language.empty?

        code = pre.at_css("code")
        code["class"] = [code["class"], "language-#{language}"].compact.join(" ") if code
        pre["lang"] = language
        pre["data-website-mermaid"] = "true" if language == "mermaid"
      end
    end

    def build_published_site_model
      relations = @relations.sort_by do |relation|
        [relation.source_id, relation.target_id, relation.kind.to_s, relation.fragment.to_s, span_key(relation.source_span)]
      end
      backlinks = relation_index(:link)
      embedded_by = relation_index(:embed)
      direct = @relations.group_by(&:source_id)
      corpus_only_flags = @concepts ? compute_corpus_only_flags : {}
      auto_linker = @concepts ? build_public_auto_linker(corpus_only_flags) : nil
      auto_linker = nil if auto_linker&.empty?
      collect_mentions = auto_linker && @features.fetch("relations")
      mentions_by_target = Hash.new { |h, target_id| h[target_id] = {} }

      sorted_notes = @notes.values.sort_by(&:id)
      rendered = sorted_notes.map do |note|
        context = TransclusionContext.new(host_id: note.id, sequence: 0, instances: 0, bytes: 0)
        fragment = render_with_transclusions(note.id, [], context, depth: 0)
        presentation = tab_landing_presentation(note, fragment)
        autolinked = false
        if auto_linker && !note.external_document
          note_mentions = collect_mentions ? {} : nil
          autolinked = auto_linker.decorate_fragment!(
            source_id: note.id,
            fragment: fragment,
            existing_target_ids: explicit_body_targets_for(note),
            mentions_out: note_mentions
          )
          if note_mentions
            note_mentions.each do |target_id, info|
              mentions_by_target[target_id][note.id] = info
            end
          end
        end
        assert_block_anchors_rendered(note, fragment)
        minutes = ReadingTime.minutes(fragment)
        security = content_security_needs(fragment)
        if @concepts && note.has_h1 && (heading = extract_kb_heading(fragment))
          presentation["lead_h1_html"] = heading
        end
        content = context.host_html && presentation.empty? && !autolinked ? context.host_html : fragment.to_html
        [note, presentation, content, minutes, security]
      end

      implicit_by_target = collect_mentions ? finalize_implicit_mention_cards(mentions_by_target) : {}

      notes = rendered.map do |note, presentation, content, minutes, security|
        PublishedNote.new(
          id: note.id,
          title: note.title,
          route: note.route,
          content: content,
          properties: note.properties,
          display_properties: published_properties(note),
          markdown_source: PublishedMarkdown.content(
            title: note.title,
            body: note.body,
            has_h1: note.has_h1,
            image_urls: published_markdown_image_urls(note)
          ),
          authored_text: note.authored_text,
          reading_time_minutes: minutes,
          preview: note.preview,
          outline: note.outline.reject { |heading| heading.fetch("id") == presentation["hidden_title_id"] },
          updated: note.updated,
          created: note.created,
          content_type: note.content_type,
          published_at: note.published_at,
          nav_order: note.nav_order,
          nav_exclude: note.nav_exclude,
          directory_index: directory_index_note?(note.id),
          has_h1: note.has_h1,
          presentation: presentation,
          feature_flags: note.feature_flags,
          content_security: security,
          image_url: published_image_url(note),
          source_url: note.properties["source_url"] || note.properties["source"],
          source_links: published_source_links(note),
          topics: published_topics(note),
          related: published_related_cards(note),
          links: relation_cards(direct.fetch(note.id, []).select { |item| item.kind == :link && item.property != "related" }),
          backlinks: relation_cards(backlinks.fetch(note.id, []), source: true),
          embedded_by: relation_cards(embedded_by.fetch(note.id, []), source: true),
          implicit_mentions: implicit_by_target.fetch(note.id, []),
          corpus_only: corpus_only_flags.fetch(note.id, false)
        )
      end
      graph_edges = graph_edges_for(relations)
      PublishedSiteModel.new(
        notes: notes,
        notes_by_id: notes.to_h { |note| [note.id, note] },
        recommendations: @recommendations || {},
        directory_index_paths: @directory_index_paths,
        relations: relations,
        graph_edges: graph_edges,
        graph_degrees: graph_degrees_for(notes, graph_edges)
      )
    end

    # Keep headings that need locale URL rewriting in the page body.
    def extract_kb_heading(fragment)
      first = fragment.children.find { |child| !child.text? || !child.text.strip.empty? }
      return unless first&.name == "h1"
      return if first.css("[href], [src]").any? { |el| el["src"] || !el["href"].to_s.start_with?("#") }

      first["class"] = (first["class"].to_s.split | ["note-title"]).join(" ")
      first.remove.to_html
    end

    # Apply landing-page presentation to this page's final fragment only. The
    # source fragment stays intact when another note transcludes this index.
    def tab_landing_presentation(note, fragment)
      return {} unless note.content_type == "page" && directory_index_note?(note.id) && note.properties["tab"]

      first = note.outline.first
      label = note.properties.fetch("tab")["label"] || note.title
      return {} unless first && first.fetch("level") == 1 && first.fetch("label").split.join(" ") == label.split.join(" ")

      heading = fragment.element_children.first
      return {} unless heading&.name == "h1" && heading["id"] == first.fetch("id")

      heading["class"] = [heading["class"], "visually-hidden"].compact.join(" ")
      heading.css("a").each { |link| link.replace(link.children) }
      { "hidden_title_id" => first.fetch("id"),
        "empty_intro" => fragment.children.all? { |node| node == heading || (node.text? && node.text.strip.empty?) } }
    end

    def published_properties(note)
      return [] unless note.properties.any? { |name, _| NoteProperties.visible?(name, hidden: @hidden_property_names) }

      links = {}
      note.occurrences.each do |occurrence|
        next unless occurrence.syntax == :frontmatter_property
        next unless NoteProperties.visible?(occurrence.property, hidden: @hidden_property_names)
        next unless occurrence.resolved_type == :note && !occurrence.unresolved

        target = @notes.fetch(occurrence.target_id)
        links[[occurrence.property, occurrence.property_index]] = {
          "kind" => "wiki_link",
          "text" => occurrence.display || target.title,
          "url" => occurrence_href(target.route, occurrence)
        }
      end
      NoteProperties.project(note.properties, hidden: @hidden_property_names, links: links)
    end

    def occurrence_href(target_route, occurrence)
      fragment = occurrence.anchor_id ? "^#{occurrence.anchor_id}" : occurrence.fragment
      @url_builder.href(target_route) + @url_builder.fragment(fragment)
    end

    def content_security_needs(fragment)
      media_sources = fragment.css("video[src], audio[src], video source[src], audio source[src]")
        .filter_map { |node| ExternalMedia.https_origin(node["src"]) }
        .uniq
        .sort
      frame_sources = fragment.css("iframe[src]")
        .filter_map { |node| ExternalMedia.https_origin(node["src"]) }
        .uniq
        .sort
      pdf_sources = fragment.css("[data-website-pdf-source]").filter_map { |node| ExternalMedia.https_origin(node["data-website-pdf-source"]) }.uniq.sort
      tweet = !fragment.at_css("[data-website-tweet]").nil?
      ContentSecurityNeeds.new(
        media_sources: media_sources,
        frame_sources: (frame_sources + (tweet ? ["https://platform.twitter.com"] : []) + (pdf_sources.empty? ? [] : ["blob:"])).uniq.sort,
        script_sources: tweet ? ["https://platform.twitter.com"] : [],
        connect_sources: pdf_sources
      )
    end

    # A plain category can name a unique public note, independently of how
    # other notes spell their categories. It never creates a graph edge.
    def category_notes
      @category_notes ||= @notes.values.each_with_object({}) do |note, index|
        [note.title, File.basename(note.id, NOTE_EXTENSION)].each do |name|
          key = name.unicode_normalize(:nfc).downcase(:fold)
          index[key] = index.fetch(key, note).equal?(note) ? note : nil
        end
      end
    end

    def published_topics(note)
      note.topics.filter_map do |topic|
        occurrence = topic.occurrence
        unless occurrence
          value = { "kind" => topic.kind, "name" => topic.name }
          if @concepts && topic.kind == "category"
            target = category_notes[topic.name.unicode_normalize(:nfc).downcase(:fold)]
            if target
              value["url"] = @url_builder.href(target.route)
              value["target_id"] = target.id
            end
          end
          next value
        end

        target = @notes[occurrence.target_id]
        name = occurrence.display || target&.title || occurrence.raw_target
        value = { "kind" => topic.kind, "name" => name }
        if target && !occurrence.unresolved
          value["url"] = occurrence_href(target.route, occurrence)
          value["target_id"] = target.id if @concepts && topic.kind == "category"
        end
        value
      end.uniq
    end

    def render_with_transclusions(note_id, stack, context, depth:, raw_fragment: nil, resolved_anchor_id: nil)
      if depth.zero?
        fragment = @notes.fetch(note_id).base_fragment.dup
        host_html = fragment.to_html
        bytes = host_html.bytesize
      else
        fragment, bytes = cached_transclusion_selection(note_id, raw_fragment, resolved_anchor_id)
      end
      unless consume_transclusion_bytes(context, bytes, note_id)
        return transclusion_limit_fragment(fragment.document, "expanded HTML exceeds #{MAX_TRANSCLUSION_BYTES} bytes")
      end

      placeholders = fragment.css("website-embed").to_a
      context.host_html = host_html if depth.zero? && placeholders.empty?
      placeholders.each do |placeholder|
        target_id = placeholder["data-source-id"]
        if stack.include?(target_id) || target_id == note_id
          replacement = Nokogiri::XML::Node.new("span", fragment.document)
          replacement["class"] = "website-embed website-embed--cycle"
          replacement.content = "Embed cycle"
          transfer_replacement_identity(placeholder, replacement)
          placeholder.replace(replacement)
          next
        end

        unless consume_transclusion_instance(context, depth + 1, note_id)
          placeholder.replace(transclusion_limit_node(fragment.document, "embed expansion limit reached"))
          next
        end

        selected = render_with_transclusions(
          target_id,
          stack + [note_id],
          context,
          depth: depth + 1,
          raw_fragment: placeholder["data-fragment"],
          resolved_anchor_id: placeholder["data-anchor-id"]
        )
        context.sequence += 1
        prefix = "embed-#{@url_builder.slug(context.host_id)}-#{context.sequence}-"
        rewrite_fragment_ids(selected, prefix)

        wrapper = Nokogiri::XML::Node.new("section", fragment.document)
        wrapper["class"] = "website-transclusion website-embed"
        wrapper["data-source-id"] = target_id
        transfer_replacement_identity(placeholder, wrapper)
        source = Nokogiri::XML::Node.new("a", fragment.document)
        source["class"] = "website-transclusion__source website-embed__source"
        source["href"] = placeholder["data-href"]
        source.content = "From #{@notes.fetch(target_id).title}"
        wrapper.add_child(source)
        embedded_content = Nokogiri::XML::Node.new("div", fragment.document)
        embedded_content["class"] = "website-transclusion__content website-embed__content"
        selected.children.to_a.each { |child| embedded_content.add_child(child.unlink) }
        wrapper.add_child(embedded_content)
        placeholder.replace(wrapper)
      end
      fragment
    end

    def cached_transclusion_selection(note_id, raw_fragment, resolved_anchor_id)
      key = [note_id, raw_fragment.to_s, resolved_anchor_id.to_s]
      selected, bytes = @transclusion_selection_cache[key] ||= begin
        fragment = @notes.fetch(note_id).base_fragment.dup
        selection = select_transclusion_fragment(fragment, raw_fragment, resolved_anchor_id)
        [selection, selection.to_html.bytesize].freeze
      end
      [selected.dup, bytes]
    end

    def consume_transclusion_instance(context, depth, path)
      return transclusion_limit(context, "embed depth exceeds #{MAX_TRANSCLUSION_DEPTH}", path) if depth > MAX_TRANSCLUSION_DEPTH
      return transclusion_limit(context, "embed instances exceed #{MAX_TRANSCLUSION_INSTANCES}", path) if context.instances >= MAX_TRANSCLUSION_INSTANCES

      context.instances += 1
      true
    end

    def consume_transclusion_bytes(context, amount, path)
      return transclusion_limit(context, "expanded HTML exceeds #{MAX_TRANSCLUSION_BYTES} bytes", path) if context.bytes + amount > MAX_TRANSCLUSION_BYTES

      context.bytes += amount
      true
    end

    def transclusion_limit(_context, message, path)
      error_or_warning("embed_budget_exceeded", message, path, nil, fatal: production?)
      raise ExpansionLimitExceeded if production?

      false
    end

    def transclusion_limit_fragment(document, message)
      fragment = Nokogiri::HTML5.fragment("")
      fragment.add_child(transclusion_limit_node(document, message))
      fragment
    end

    def transclusion_limit_node(document, message)
      node = Nokogiri::XML::Node.new("span", document)
      node["class"] = "website-embed website-embed--limited"
      node["role"] = "status"
      node.content = message
      node
    end

    def transfer_replacement_identity(source, replacement)
      replacement["id"] = source["id"] if source["id"]
    end

    def assert_block_anchors_rendered(note, fragment)
      anchors = note.anchors.select { |anchor| anchor.kind == :block }
      return if anchors.empty?

      counts = fragment.css("[id]").each_with_object(Hash.new(0)) { |node, memo| memo[node["id"]] += 1 }
      anchors.each do |anchor|
        next if counts[anchor.id] == 1

        error(
          "block_anchor_realization",
          "block ID #{anchor.id.inspect} rendered #{counts[anchor.id]} matching DOM targets instead of one",
          note.id
        )
      end
    end

    def select_transclusion_fragment(fragment, raw_fragment, resolved_anchor_id = nil)
      return fragment unless raw_fragment && !raw_fragment.empty?

      identifier = resolved_anchor_id.to_s
      identifier = raw_fragment.start_with?("^") ? raw_fragment.delete_prefix("^") : @url_builder.slug(raw_fragment.split("#").last) if identifier.empty?
      # Match the attribute value in Ruby instead of interpolating it into a
      # CSS ID selector. CSS selectors need a special escape for leading
      # digits, while HTML fragment IDs do not.
      target = fragment.css("[id]").find { |candidate| candidate["id"] == identifier }
      return empty_embed_fragment(fragment, raw_fragment) unless target
      if target["class"].to_s.split.include?("website-block-anchor") && target.next_element
        return fragment_for_node(target.next_element)
      end
      return fragment_for_node(target) unless target.name.match?(/\Ah[1-6]\z/)

      level = target.name.delete_prefix("h").to_i
      selected = Nokogiri::HTML5.fragment("")
      cursor = target
      while cursor
        break if cursor != target && cursor.element? && cursor.name.match?(/\Ah[1-6]\z/) && cursor.name.delete_prefix("h").to_i <= level

        following = cursor.next_sibling
        selected.add_child(cursor.unlink)
        cursor = following
      end
      selected
    end

    def fragment_for_node(node)
      selected = Nokogiri::HTML5.fragment("")
      if node.name == "li" && %w[ul ol].include?(node.parent&.name)
        list = Nokogiri::XML::Node.new(node.parent.name, node.document)
        node.parent.attribute_nodes.each { |attribute| list[attribute.name] = attribute.value }
        list.add_child(node.unlink)
        selected.add_child(list)
      else
        selected.add_child(node.unlink)
      end
      selected
    end

    def empty_embed_fragment(fragment, label)
      selected = Nokogiri::HTML5.fragment("")
      span = Nokogiri::XML::Node.new("span", fragment.document)
      span["class"] = "website-embed website-embed--unresolved"
      span.content = "Missing fragment: #{label}"
      selected.add_child(span)
      selected
    end

    def rewrite_fragment_ids(fragment, prefix)
      fragment.css("*").each do |node|
        node.attribute_nodes.each do |attribute|
          name = attribute.namespace&.prefix ? "#{attribute.namespace.prefix}:#{attribute.name}" : attribute.name
          value = attribute.value
          case name
          when "id", "for", "list", "form", "aria-activedescendant", "aria-details", "aria-errormessage"
            node[name] = "#{prefix}#{value}"
          when "href", "xlink:href"
            node[name] = "##{prefix}#{value.delete_prefix('#')}" if value.start_with?("#")
          when "aria-labelledby", "aria-describedby", "aria-controls", "aria-owns", "headers", "itemref"
            node[name] = value.split.map { |id| "#{prefix}#{id}" }.join(" ")
          when "style", "clip-path", "fill", "filter", "mask", "marker-start", "marker-mid", "marker-end", "stroke"
            node[name] = value.gsub(/url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/) do
              "url(#{Regexp.last_match(1)}##{prefix}#{Regexp.last_match(2)}#{Regexp.last_match(1)})"
            end
          end
        end
      end
    end

    def published_image_url(note)
      path = @image_paths[note.id]
      return nil unless path

      route = @html_routes_by_source.fetch(path) { @url_builder.attachment_route(path) }
      @url_builder.absolute_url(route) || @url_builder.href(route)
    end

    def repository_links(path)
      repository = @config.repository.to_s
      return {} unless repository.match?(/\A[\w.-]+\/[\w.-]+\z/)

      branch = URI.encode_uri_component(@config.edit_branch.to_s.empty? ? "main" : @config.edit_branch.to_s)
      source = [@config.source.to_s, path].reject(&:empty?).map { |part| part.split("/").map { |segment| URI.encode_uri_component(segment) }.join("/") }.join("/")
      base = "https://github.com/#{repository}"
      {
        "edit" => "#{base}/edit/#{branch}/#{source}",
        "history" => "#{base}/commits/#{branch}/#{source}",
        "source" => "#{base}/blob/#{branch}/#{source}",
        "issue" => "#{base}/issues/new?title=#{URI.encode_uri_component("Issue with #{path}")}"
      }
    end

    def published_source_links(note)
      links = repository_links(note.id)
      if note.external_document
        links = links.merge(
          "imported" => note.external_document.source_url,
          "repository" => GitHubMarkdown.repository_url(note.external_document.repository)
        )
      end
      links
    end

    def build_generated_files(pages, model, theme_output)
      artifacts = theme_output.artifacts.filter_map do |artifact|
        case artifact
        when "catalog"
          json_file("/assets/website/catalog.v1.json", catalog_payload(model))
        when "graph"
          # Graph URLs already include the locale prefix so pruning measures the final payload.
          json_file("/assets/website/graph.v1.json", graph_payload(model), localize_content: false)
        when "search"
          json_file("/assets/website/search.v1.json", search_payload(model))
        when "sitemap"
          GeneratedFile.new(route: "/sitemap.xml", content: sitemap_xml(pages), media_type: "application/xml")
        when "feed"
          candidates = theme_output.feed_note_ids.map { |id| model.notes_by_id.fetch(id) }
          feed = feed_xml(candidates)
          GeneratedFile.new(route: "/feed.xml", content: feed, media_type: "application/atom+xml") if feed
        else
          raise ArgumentError, "unknown generated artifact #{artifact.inspect}"
        end
      end
      markdown = model.notes.map do |note|
        GeneratedFile.new(
          route: PublishedMarkdown.route(note.route),
          content: note.markdown_source,
          media_type: "text/markdown"
        )
      end
      artifacts + markdown
    end

    def catalog_payload(model)
      {
        "schema_version" => 1,
        "notes" => model.notes.map do |note|
          {
            "id" => note.id,
            "title" => note.title,
            "url" => @url_builder.href(note.route),
            "aliases" => Array(note.properties["aliases"]),
            "tags" => Array(note.properties["tags"]),
            "description" => note.properties["description"],
            "preview" => note.preview,
            "updated" => note.updated,
            "content_type" => note.content_type,
            "published_at" => note.published_at
          }
        end
      }
    end

    def graph_payload(model)
      raw_nodes = model.notes.map do |note|
        {
          "id" => note.id,
          "title" => note.title[0, GraphBudget::TITLE_LENGTH],
          "url" => @graph_href.call(note.route),
          "tags" => Array(note.properties["tags"]),
          "degree" => model.graph_degrees.fetch(note.id)
        }
      end
      # Localized URLs can change how many nodes fit in each locale.
      # Merging the two objects replaces two braces with a comma and the file's final newline.
      header = { "schema_version" => 1 }
      pruned = GraphBudget.prune(
        nodes: raw_nodes,
        edges: model.graph_edges,
        max_nodes: GraphBudget::GLOBAL_NODES,
        max_edges: GraphBudget::GLOBAL_EDGES,
        max_bytes: GraphBudget::GLOBAL_BYTES - JSON.generate(header).bytesize
      )
      header.merge(pruned)
    end

    def search_payload(model)
      notes = model.notes
      types = @search_config.fetch("content_types")
      notes = notes.select { |note| types.include?(note.content_type) } unless types.empty?
      total = notes.size
      limit = [@search_config.fetch("max_entries") || 5_000, 5_000].min
      notes = notes.sort_by { |note| [note.published_at || note.updated || "", note.id] }.reverse.first(limit)
      # Reserve envelope and per-document space for localized URL prefixes.
      bytes = 1_024
      documents = notes.filter_map do |note|
        document = {
          "id" => note.id,
          "title" => note.title[0, 512],
          "url" => @url_builder.href(note.route),
          "aliases" => Array(note.properties["aliases"]).first(32).map { |value| value[0, 128] },
          "tags" => Array(note.properties["tags"]).first(32).map { |value| value[0, 128] },
          "text" => @search_config.fetch("mode") == "summary" ? note.preview.to_s[0, [@search_config.fetch("excerpt_length"), 2_000].min] : note.authored_text
        }
        size = JSON.generate(document).bytesize + 256
        next if bytes + size > 8_388_608

        bytes += size
        document
      end
      truncated = documents.size < total
      warning("search_budget", "Search indexes #{documents.size} of #{total} eligible notes; narrow content_types or max_entries to choose the searchable subset") if truncated
      {
        "schema_version" => 1,
        "documents" => documents,
        "total_documents" => total,
        "truncated" => truncated
      }
    end

    def graph_edges_for(relations)
      counts = Hash.new(0)
      relations.each { |relation| counts[[relation.source_id, relation.target_id, relation.kind.to_s]] += 1 }
      counts.keys.sort.map do |source, target, kind|
        { "source" => source, "target" => target, "kind" => kind, "count" => counts[[source, target, kind]] }
      end
    end

    def graph_degrees_for(notes, edges)
      neighbours = notes.to_h { |note| [note.id, {}] }
      edges.each do |edge|
        source = edge.fetch("source")
        target = edge.fetch("target")
        neighbours.fetch(source)[target] = true
        neighbours.fetch(target)[source] = true
      end
      neighbours.transform_values(&:length)
    end

    def json_file(route, payload, localize_content: true)
      GeneratedFile.new(route: route, content: "#{JSON.generate(payload)}\n", media_type: "application/json", localize_content: localize_content)
    end

    def sitemap_xml(pages)
      urls = pages.reject { |page| %w[404 redirect].include?(page.data.dig("website", "kind")) || Robots.noindex?(page.data.dig("website", "robots")) }
        .map(&:route).sort
      body = urls.map { |route| "  <url><loc>#{h(@url_builder.absolute_url(route))}</loc></url>" }.join("\n")
      %(<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n#{body}\n</urlset>\n)
    end

    def feed_xml(candidates)
      if candidates.empty?
        warning("feed_skipped_empty", "feed skipped because there are no public notes")
        return nil
      end

      missing = candidates.select { |note| feed_timestamp(note).nil? }
      unless missing.empty?
        warning("feed_omitted_missing_time", "feed omitted #{missing.length} public note(s) without an explicit update time or post publication time")
      end

      candidates -= missing
      return nil if candidates.empty?

      notes = candidates.sort_by { |note| [chronology_key(feed_timestamp(note)), note.id] }.reverse
      notes = notes.first(@feed_config.fetch("max_entries")) if @feed_config.fetch("max_entries")
      updated = feed_timestamp(notes.first)
      entries = notes.map do |note|
        published = note.published_at ? "\n    <published>#{h(note.published_at)}</published>" : ""
        <<~XML.chomp
          <entry>
            <id>#{h(@url_builder.absolute_url(note.route))}</id>
            <title>#{h(note.title)}</title>
            <link href="#{h(@url_builder.absolute_url(note.route))}" />
            <updated>#{h(feed_timestamp(note))}</updated>#{published}
            <summary>#{h(note.preview)}</summary>
          </entry>
        XML
      end.join("\n")
      <<~XML
        <?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns="http://www.w3.org/2005/Atom">
          <id>#{h(@url_builder.absolute_url("/"))}</id>
          <title>#{h(@config.title.to_s)}</title>
          <updated>#{h(updated)}</updated>
          <link href="#{h(@url_builder.absolute_url("/feed.xml"))}" rel="self" />
        #{entries.lines.map { |line| "  #{line}" }.join}</feed>
      XML
    end

    def feed_timestamp(note)
      note.updated || (note.content_type == "post" ? note.published_at : nil)
    end

    def chronology_key(value)
      [0, DateTime.iso8601(value.to_s).new_offset(0).ajd]
    rescue Date::Error
      [1, value.to_s]
    end

    def build_projected_files
      @projected_attachment_paths.to_a.sort.map do |path|
        entry = @attachments.fetch(path)
        ProjectedFile.new(
          source_path: path,
          route: @url_builder.attachment_route(path),
          media_type: entry.media_type,
          size: entry.size,
          device: entry.device,
          inode: entry.inode,
          mtime_ns: entry.mtime_ns
        )
      end
    end

    def preflight_routes(pages, generated_files, projected_files, reserved_namespaces)
      registry = DestinationRegistry.new
      (pages + generated_files + projected_files).each do |output|
        destination = destination_key(output)
        conflict = registry.add(destination, output)
        if conflict
          readme_index = [output, conflict].find { |candidate| readme_directory_index_output?(candidate) }
          if readme_index
            note_id = readme_index.data.dig("website", "id")
            conflicting_output = readme_index.equal?(output) ? conflict : output
            error(
              "route_collision",
              "README.md becomes its folder index route and collides with #{conflicting_output.route}; set publish: false or rename it",
              note_id
            )
          else
            error(
              "route_collision",
              "#{output_owner(output)} at #{output.route} collides with #{output_owner(conflict)} at #{conflict.route}",
              output.is_a?(ProjectedFile) ? output.source_path : output.route
            )
          end
        end
      end

      namespace_keys = reserved_namespaces.map do |namespace|
        @url_builder.collision_key(namespace).delete_suffix("/")
      end
      @notes.each_value do |note|
        page_key = @url_builder.collision_key(note.route).delete_suffix("/")
        next unless namespace_keys.any? { |namespace| page_key == namespace || page_key.start_with?("#{namespace}/") }

        error("route_collision", "note route collides with a generated system namespace", note.route)
      end

      return unless production? && @notes.any?
      index_count = pages.count { |page| page.route == "/" }
      error("invalid_index_count", "production must generate exactly one /index.html", nil) unless index_count == 1
    end

    def readme_directory_index_output?(output)
      return false unless output.is_a?(PageOutput)

      website = output.data["website"]
      note_id = website.is_a?(Hash) && website["id"]
      website.is_a?(Hash) && website["directory_index"] == true &&
        File.basename(note_id.to_s) == DirectoryIndexes::FALLBACK_BASENAME
    end

    def output_owner(output)
      if output.is_a?(ProjectedFile)
        "projected source #{output.source_path}"
      elsif output.is_a?(PageOutput)
        note_id = output.data.dig("website", "id")
        note_id ? "note #{note_id}" : "theme page"
      else
        "generated artifact"
      end
    end

    def destination_key(output)
      key = @url_builder.collision_key(output.route)
      if output.is_a?(PageOutput)
        key.end_with?("/") ? "#{key}index.html" : key
      else
        output.route.end_with?("/") ? key : key.delete_suffix("/")
      end
    end

    def resolve_note_path(source_id, raw_target)
      decoded = safe_decode(raw_target).unicode_normalize(:nfc).tr("\\", "/")
      return [nil, false] if decoded.empty?
      return [nil, false] if attachment_extension?(decoded)

      rooted = decoded.delete_prefix("/")
      root_candidate = ensure_md(rooted)
      return [root_candidate, false] if @notes.key?(root_candidate)

      source_prefix = @normalized_source_prefix
      source_prefixed = !source_prefix.empty? && source_prefix != "." && rooted.start_with?("#{source_prefix}/")
      if source_prefixed
        stripped = rooted.delete_prefix("#{source_prefix}/")
        unless stripped.empty?
          stripped_candidate = ensure_md(stripped)
          return [stripped_candidate, false] if @notes.key?(stripped_candidate)
        end
      end

      if decoded.start_with?("./", "../")
        relative = clean_relative(File.dirname(source_id), decoded)
        return [nil, false] unless relative
        candidate = ensure_md(relative)
        return [candidate, false] if @notes.key?(candidate)
        return [nil, false]
      end

      relative = clean_relative(File.dirname(source_id), decoded)
      if relative
        candidate = ensure_md(relative)
        return [candidate, false] if @notes.key?(candidate)
      end

      # An explicit source path must never retarget a private or missing note.
      return [nil, false] if source_prefixed

      basename = File.basename(rooted, NOTE_EXTENSION).unicode_normalize(:nfc).downcase(:fold)
      candidates = @basename_index.fetch(basename, [])
      return [candidates.first, false] if candidates.one?
      return [nil, true] if candidates.length > 1

      [nil, false]
    end

    def resolve_attachment_path(source_id, raw_target)
      decoded = safe_decode(raw_target).unicode_normalize(:nfc).tr("\\", "/").delete_prefix("/")
      return [nil, false] if decoded.empty?

      candidates = []
      candidates << decoded
      relative = clean_relative(File.dirname(source_id), decoded)
      candidates << relative if relative && relative != decoded
      candidates.each { |candidate| return [candidate, false] if @attachments.key?(candidate) }

      return [nil, false] if decoded.include?("/")

      folded = File.basename(decoded).unicode_normalize(:nfc).downcase(:fold)
      matches = @attachment_basename_index.fetch(folded, [])
      return [matches.first, false] if matches.one?

      [nil, matches.length > 1]
    end

    def split_target(raw, kind, parse_size: true)
      text = raw.to_s.strip
      # A pipe inside a Markdown destination is part of the URL. Its image
      # dimensions come from alt text, separately from wiki embed options.
      target_and_fragment, size_option = parse_size ? text.split("|", 2) : [text, nil]
      target, fragment = target_and_fragment.split("#", 2)
      options = {}
      if size_option&.match?(/\A\d+(?:x\d+)?\z/)
        width, height = size_option.split("x", 2)
        options["width"] = width.to_i
        options["height"] = height.to_i if height
      end

      if kind == :embed && File.extname(target.to_s).downcase == ".pdf" && fragment
        page, height = ExternalMedia.pdf_options(fragment)
        options["page"] = page if page
        options["height"] = height if height
        fragment = nil
      end
      [target.to_s.strip, fragment&.strip, options]
    end

    def external_url?(raw_url, path, span, media: false)
      text = raw_url.to_s.strip
      scheme = text[/\A([a-z][a-z0-9+.-]*):/i, 1]&.downcase
      return false unless scheme

      if DANGEROUS_SCHEMES.include?(scheme) || !EXTERNAL_SCHEMES.include?(scheme)
        error("unsafe_url", "URL scheme is not allowed", path, span)
      elsif media && scheme != "https"
        error("unsafe_url", "author media URLs must use HTTPS", path, span)
      end
      true
    end

    def attachment_extension?(target)
      extension = File.extname(target).downcase
      !extension.empty? && extension != NOTE_EXTENSION
    end

    def deterministic_created(note)
      note.properties["created"] || note.entry.first_committed_at
    end

    def relation_index(kind)
      index = Hash.new { |hash, key| hash[key] = [] }
      @relations.each { |relation| index[relation.target_id] << relation if relation.kind == kind }
      index
    end

    def relation_cards(relations, source: false)
      ids = relations.map { |relation| source ? relation.source_id : relation.target_id }.uniq.sort
      ids.map do |id|
        note = @notes.fetch(id)
        { "id" => id, "title" => note.title, "url" => @url_builder.href(note.route) }
      end
    end

    def published_related_cards(note)
      seen = {}
      note.occurrences.filter_map do |occurrence|
        next unless occurrence.syntax == :frontmatter_property && occurrence.property == "related"
        next unless occurrence.resolved_type == :note && !occurrence.unresolved
        next if seen[occurrence.target_id]

        seen[occurrence.target_id] = true
        target = @notes.fetch(occurrence.target_id)
        {
          "id" => target.id,
          "title" => occurrence.display || target.title,
          "url" => occurrence_href(target.route, occurrence)
        }
      end
    end

    def token_url(note, index)
      "https://obsidian.invalid/ref/#{note.scanner.token_namespace}/#{index}"
    end

    def published_markdown_image_urls(note)
      note.occurrences.each_with_object({}) do |occurrence, urls|
        next unless occurrence.syntax == :markdown_image && %i[attachment projected_file].include?(occurrence.resolved_type)
        next unless MediaPolicy.kind(occurrence.target_path) == :image

        route = @html_routes_by_source.fetch(occurrence.target_path) { @url_builder.attachment_route(occurrence.target_path) }
        urls[occurrence.raw_target] = @url_builder.absolute_url(route) || @url_builder.href(route)
      end
    end

    def source_span(position)
      return nil unless position
      SourceSpan.new(
        start_line: position[:start_line],
        start_column: position[:start_column],
        end_line: position[:end_line],
        end_column: position[:end_column]
      )
    end

    def sourcepos_value(position)
      "#{position.fetch(:start_line)}:#{position.fetch(:start_column)}-#{position.fetch(:end_line)}:#{position.fetch(:end_column)}"
    end

    def parse_sourcepos_value(value)
      match = value.to_s.match(/\A(\d+):(\d+)-(\d+):(\d+)\z/)
      return { start_line: 0, start_column: 0, end_line: 0, end_column: 0 } unless match

      {
        start_line: match[1].to_i,
        start_column: match[2].to_i,
        end_line: match[3].to_i,
        end_column: match[4].to_i
      }
    end

    def span_key(span)
      return [0, 0, 0, 0] unless span
      [span.start_line, span.start_column, span.end_line, span.end_column]
    end

    def first_h1(document)
      heading = document.find { |node| node.type == :heading && node.header_level == 1 }
      heading && plain_node_text(heading).strip
    end

    def plain_node_text(node)
      node.walk.filter_map do |child|
        child.string_content if %i[text code].include?(child.type)
      rescue TypeError
        nil
      end.join
    end

    def filename_title(path)
      File.basename(path, NOTE_EXTENSION).tr("-_", " ")
    end

    def visible_text(fragment)
      copy = fragment.dup
      copy.css("script, style, template, website-embed, .website-transclusion__source").remove
      copy.text.gsub(/\s+/, " ").strip
    end

    def truncate(text, limit)
      value = text.to_s.gsub(/\s+/, " ").strip
      return value if value.length <= limit

      "#{value[0, limit - 1].rstrip}…"
    end

    def image_node(document, occurrence, href)
      node = Nokogiri::XML::Node.new("img", document)
      node["src"] = href
      node["alt"] = occurrence.display.to_s
      node["loading"] = "lazy"
      node["decoding"] = "async"
      node["width"] = occurrence.options["width"].to_s if occurrence.options&.key?("width")
      node["height"] = occurrence.options["height"].to_s if occurrence.options&.key?("height")
      node
    end

    def media_node(document, name, href, media_type)
      node = Nokogiri::XML::Node.new(name, document)
      node["controls"] = "controls"
      node["preload"] = "metadata"
      node["playsinline"] = "playsinline" if name == "video"
      source = Nokogiri::XML::Node.new("source", document)
      source["src"] = href
      source["type"] = media_type.to_s unless media_type.to_s.empty?
      node.add_child(source)
      node
    end

    def external_av_node(document, descriptor, label, kind)
      node = media_node(document, kind, descriptor.source_url, descriptor.media_type)
      node["class"] = "website-external-#{kind}"
      node["aria-label"] = label.to_s.strip unless label.to_s.strip.empty?
      fallback = Nokogiri::XML::Node.new("a", document)
      fallback["href"] = descriptor.fallback_url
      fallback["rel"] = "noopener noreferrer"
      fallback.content = label.to_s.strip.empty? ? "Open #{kind}" : label.to_s.strip
      node.add_child(fallback)
      node
    end

    def external_pdf_node(document, descriptor, label)
      wrapper = Nokogiri::XML::Node.new("figure", document)
      wrapper["class"] = "website-external-pdf"
      wrapper["data-website-pdf-source"] = descriptor.source_url
      wrapper["data-pdf-height"] = descriptor.height.to_s
      wrapper["data-pdf-preview"] = "Preview PDF"
      wrapper["data-pdf-close"] = "Close preview"
      wrapper["data-pdf-loading"] = "Loading PDF…"
      wrapper["data-pdf-error"] = "Preview unavailable. Open the PDF using its link."
      fallback = Nokogiri::XML::Node.new("a", document)
      fallback["class"] = "website-external-pdf__fallback"
      fallback["href"] = descriptor.fallback_url
      fallback["target"] = "_blank"
      fallback["rel"] = "noopener noreferrer"
      fallback.content = label.to_s.strip.empty? ? "Open PDF" : label.to_s.strip
      wrapper.add_child(fallback)
      button = Nokogiri::XML::Node.new("button", document)
      button["type"] = "button"
      button["data-pdf-preview"] = ""
      button["aria-expanded"] = "false"
      button["hidden"] = ""
      button.content = "Preview PDF"
      wrapper.add_child(button)
      status = Nokogiri::XML::Node.new("span", document)
      status["data-pdf-status"] = ""
      status["role"] = "status"
      wrapper.add_child(status)
      wrapper
    end

    def external_player_node(document, descriptor, label)
      node = Nokogiri::XML::Node.new("iframe", document)
      node["class"] = "website-external-player website-external-player--#{descriptor.provider}"
      node["data-website-external-player"] = descriptor.provider.to_s
      node["src"] = descriptor.source_url
      node["title"] = label.to_s.strip.empty? ? (descriptor.title || external_player_title(descriptor.provider)) : label.to_s.strip
      node["loading"] = "lazy"
      node["referrerpolicy"] = "strict-origin-when-cross-origin"
      node["allow"] = descriptor.iframe_allow if descriptor.iframe_allow
      node["allowfullscreen"] = "allowfullscreen"
      node["width"] = descriptor.width.to_s if descriptor.width
      node["height"] = descriptor.height.to_s if descriptor.height
      node
    end

    def external_web_frame_node(document, descriptor)
      wrapper = Nokogiri::XML::Node.new("figure", document)
      wrapper["class"] = "website-external-frame"
      frame = Nokogiri::XML::Node.new("iframe", document)
      frame["class"] = "website-external-frame__viewport"
      frame["data-website-external-frame"] = "web"
      frame["src"] = descriptor.source_url
      frame["title"] = descriptor.title
      frame["loading"] = "lazy"
      frame["referrerpolicy"] = "strict-origin-when-cross-origin"
      frame["sandbox"] = descriptor.iframe_sandbox
      frame["allowfullscreen"] = "allowfullscreen"
      frame["width"] = descriptor.width.to_s if descriptor.width
      frame["height"] = descriptor.height.to_s
      wrapper.add_child(frame)
      fallback = Nokogiri::XML::Node.new("a", document)
      fallback["class"] = "website-external-frame__fallback"
      fallback["href"] = descriptor.fallback_url
      fallback["target"] = "_blank"
      fallback["rel"] = "noopener noreferrer"
      fallback.content = "Open embedded page"
      wrapper.add_child(fallback)
      wrapper
    end

    def tweet_node(document, descriptor)
      wrapper = Nokogiri::XML::Node.new("figure", document)
      wrapper["class"] = "website-tweet"
      wrapper["data-website-tweet"] = descriptor.identifier
      mount = Nokogiri::XML::Node.new("div", document)
      mount["class"] = "website-tweet__mount"
      mount["data-website-tweet-mount"] = ""
      wrapper.add_child(mount)
      fallback = Nokogiri::XML::Node.new("a", document)
      fallback["class"] = "website-tweet__fallback"
      fallback["data-website-tweet-fallback"] = ""
      fallback["href"] = descriptor.fallback_url
      fallback["target"] = "_blank"
      fallback["rel"] = "noopener noreferrer"
      fallback.content = "View post on X"
      wrapper.add_child(fallback)
      wrapper
    end

    def external_player_title(provider)
      {
        youtube: "YouTube video player",
        bilibili: "Bilibili video player",
        vimeo: "Vimeo video player"
      }.fetch(provider, "Video player")
    end

    def pdf_node(document, occurrence, href)
      data = href
      data = "#{data}#page=#{occurrence.options["page"]}" if occurrence.options&.key?("page")
      node = Nokogiri::XML::Node.new("object", document)
      node["data"] = data
      node["type"] = "application/pdf"
      node["height"] = occurrence.options.fetch("height", ExternalMedia::PDF_DEFAULT_HEIGHT).to_s
      fallback = Nokogiri::XML::Node.new("a", document)
      fallback["href"] = data
      fallback.content = "Download PDF"
      node.add_child(fallback)
      node
    end

    def download_card(document, path, href, media_type)
      node = Nokogiri::XML::Node.new("a", document)
      node["class"] = "website-download-card attachment-card"
      node["href"] = href
      node["download"] = ""
      title = Nokogiri::XML::Node.new("span", document)
      title["class"] = "website-download-card__title attachment-card__title"
      title.content = File.basename(path)
      meta = Nokogiri::XML::Node.new("span", document)
      meta["class"] = "website-download-card__meta attachment-card__type"
      meta.content = media_type.to_s.empty? ? "Download" : media_type.to_s
      node.add_child(title)
      node.add_child(meta)
      node
    end

    def clean_relative(base, target)
      joined = base.empty? || base == "." ? target : File.join(base, target)
      clean = Pathname.new(joined).cleanpath.to_s.tr("\\", "/")
      return nil if clean == ".." || clean.start_with?("../") || clean.start_with?("/")

      clean.delete_prefix("./")
    end

    def local_target_escapes_vault?(source_id, raw_target)
      decoded = safe_decode(raw_target).unicode_normalize(:nfc).tr("\\", "/")
      if decoded.start_with?("/")
        clean_relative("", decoded.delete_prefix("/")).nil?
      elsif decoded.start_with?("./", "../")
        clean_relative(File.dirname(source_id), decoded).nil?
      else
        clean_relative("", decoded).nil?
      end
    rescue ArgumentError, EncodingError
      true
    end

    def ensure_md(path)
      path.end_with?(NOTE_EXTENSION) ? path : "#{path}#{NOTE_EXTENSION}"
    end

    def safe_decode(value)
      URI.decode_uri_component(value.to_s)
    rescue ArgumentError
      value.to_s
    end

    def validated_path(entry)
      path = entry.path.to_s
      if path.empty? || path.start_with?("/", "\\") || path.include?("\0") || path.include?("\\")
        error("invalid_path", "snapshot paths must be relative POSIX paths", path)
        return nil
      end
      segments = path.split("/")
      if segments.any? { |segment| segment.empty? || segment == "." || segment == ".." } || path != path.unicode_normalize(:nfc)
        error("invalid_path", "snapshot paths must be normalized NFC paths without traversal", path)
        return nil
      end
      path
    rescue Encoding::CompatibilityError
      error("invalid_path", "snapshot path is not valid Unicode", path)
      nil
    end

    def production?
      @config&.environment.to_s != "development"
    end

    def error_or_warning(code, message, path = nil, span = nil, fatal:, property: nil)
      if fatal
        error(code, message, path, span, property: property)
      else
        warning(code, message, path, span, property: property)
      end
    end

    def error(code, message, path = nil, span = nil, property: nil)
      @diagnostics << Diagnostic.new(
        severity: :error,
        code: code,
        message: message,
        path: path,
        span: span,
        property: property
      )
    end

    def warning(code, message, path = nil, span = nil, property: nil)
      @diagnostics << Diagnostic.new(
        severity: :warning,
        code: code,
        message: message,
        path: path,
        span: span,
        property: property
      )
    end

    def sorted_diagnostics
      Diagnostics.normalize(@diagnostics)
    end

    def h(value)
      text = value.to_s.encode(Encoding::UTF_8, invalid: :replace, undef: :replace, replace: "\uFFFD")
      CGI.escapeHTML(text.gsub(FrontMatter::XML_INVALID_CHARACTER, "\uFFFD"))
    end
  end
end

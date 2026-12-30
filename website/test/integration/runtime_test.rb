# frozen_string_literal: true

require "digest"
require "fileutils"
require "open3"
require "tmpdir"
require "test_helper"
require "jekyll_obsidian/runtime"
require "jekyll_obsidian/initializer"

class RuntimeTest < Minitest::Test
  def setup
    @root = File.realpath(Dir.mktmpdir("jekyll-obsidian-host"))
    JekyllObsidian::Initializer.run(root: @root, source: "website/docs")
    @runtime = JekyllObsidian::Runtime.new(root: @root)
  end

  def teardown
    FileUtils.remove_entry(@root)
  end

  def test_private_cognexus_vault_can_preview_and_requires_an_explicit_production_override
    File.write(File.join(@root, ".cnx.toml"), <<~TOML)
      visibility = "private"
      [publish_profile]
      visibility = "public"
    TOML
    assert_equal File.join(@root, "website/docs"), @runtime.source_root
    build(environment: "development")
    assert_includes File.read(File.join(@runtime.destination, "index.html")), "Welcome"

    error = assert_raises(Jekyll::Errors::FatalException) { build }
    assert_includes error.message, 'visibility="private"'
    config = YAML.safe_load_file(@runtime.config_path)
    config["website"]["cognexus"] = false
    File.write(@runtime.config_path, YAML.dump(config))
    build
    assert_includes File.read(File.join(@runtime.destination, "index.html")), "Welcome"
  end

  def test_cognexus_production_requires_a_public_manifest_covering_the_source
    manifest = File.join(@root, ".cnx.toml")
    {
      %(visibility = "public"\nindex_roots = ["notes"]) => "does not cover website.source",
      'index_roots = ["website/docs"]' => "visibility=nil",
      'visibility = ' => ".cnx.toml"
    }.each do |toml, reason|
      File.write(manifest, toml)
      error = assert_raises(Jekyll::Errors::FatalException) { build }
      assert_includes error.message, reason
      build(environment: "development")
    end
  end

  def test_only_the_kb_theme_consumes_cognexus_corpus_globs
    { '["../notes/**"]' => "relative patterns", "[false]" => "non-empty strings" }.each do |globs, reason|
      File.write(File.join(@root, ".cnx.toml"), %(visibility = "public"\ncorpus_only_globs = #{globs}))
      build(theme: "minimal")
      build(theme: "docs")
      error = assert_raises(Jekyll::Errors::FatalException) { build(theme: "kb") }
      assert_includes error.message, reason
      build(theme: "kb", environment: "development")
    end
  end

  def test_cognexus_uses_workspace_paths_alongside_source_relative_site_globs
    dir = File.join(@root, ".agents/config/cognexus")
    FileUtils.mkdir_p(dir)
    File.write(File.join(dir, "config.toml"), <<~TOML)
      visibility = """public"""
      index_roots = ["website"]
      corpus_only_globs = [
        "website/*/clippings/**",
        "**/raw/**",
        "unrelated/topic.md",
      ]
    TOML
    config = YAML.safe_load_file(@runtime.config_path)
    config["website"]["content"] = { "corpus_only_globs" => ["./local/**"] }
    File.write(@runtime.config_path, YAML.dump(config))
    paths = %w[clippings/a clippings/sub/b raw/c sub/raw/d local/sub/e topic]
    paths.each do |path|
      file = File.join(@runtime.source_root, "#{path}.md")
      FileUtils.mkdir_p(File.dirname(file))
      File.write(file, "---\npublish: true\n---\n# #{path}")
    end
    build(theme: "kb")
    paths.each do |path|
      html = File.read(File.join(@runtime.destination, path, "index.html"))
      assert_equal path != "topic", !!Nokogiri::HTML5.parse(html).at_css(".kb-corpus-badge"), path
    end
  end

  def test_cognexus_does_not_follow_a_symlinked_control_file
    target = File.join(@root, "private.toml")
    File.write(target, 'visibility = "private"')
    create_test_symlink(target, File.join(@root, ".cnx.toml"))
    error = assert_raises(Jekyll::Errors::FatalException) { build }
    assert_includes error.message, "symbolic link"
    build(environment: "development")
  end

  def test_localized_kb_sidebar_renders_translated_links_in_both_layouts
    source = @runtime.source_root
    translated = File.join(source, "_translations/zh-CN")
    FileUtils.mkdir_p(translated)
    File.write(File.join(source, "_locale.yml"), "name: English\n")
    File.write(File.join(translated, "_locale.yml"), "name: 简体中文\n")
    File.write(File.join(source, "Alpha.md"), "---\npublish: true\n---\n# Alpha")
    File.write(File.join(translated, "Alpha.md"), "---\ntitle: 阿尔法\n---\n概念。")
    config = YAML.safe_load_file(@runtime.config_path)
    config["website"]["i18n"] = { "enabled" => true, "locales" => %w[en zh-CN] }
    %w[top sidebar].each do |layout|
      config["website"]["navigation"] = { "layout" => layout }
      File.write(@runtime.config_path, YAML.dump(config))
      build(theme: "kb", baseurl: "/kb")
      html = Nokogiri::HTML5.parse(File.read(File.join(@runtime.destination, "zh-CN/Alpha/index.html")))
      active = html.css('.kb-tree__item a[aria-current="page"]')
      assert_equal ["阿尔法"], active.map(&:text), layout
      assert_equal "/kb/zh-CN/Alpha/", active.first["href"], layout
    end
  end

  def test_kb_atlas_and_mentions_reflect_visible_concepts_and_repeat_counts
    source = @runtime.source_root
    File.write(File.join(source, "index.md"), "---\npublish: true\nnav_exclude: true\n---\n# Home")
    File.write(File.join(source, "Survey.md"), "---\npublish: true\ncorpus_only: true\n---\nAlpha and Alpha.")
    build(theme: "kb")
    home = Nokogiri::HTML5.parse(File.read(File.join(@runtime.destination, "index.html")))
    assert_includes home.at_css(".kb-ledger-section").text, "No published concepts yet."
    assert_equal ["Survey"], home.css(".kb-ledger__link").map(&:text)

    File.write(File.join(source, "Alpha.md"), "---\npublish: true\n---\n# Alpha")
    build(theme: "kb")
    html = Nokogiri::HTML5.parse(File.read(File.join(@runtime.destination, "Alpha/index.html")))
    assert_equal "Alpha", html.at_css(".kb-entry-header h1").text.strip
    assert_empty html.css(".note-content h1")
    mentions = html.at_css(".relation-list--mentions")
    assert_equal "Survey", mentions.at_css("a").text
    assert_includes mentions.text, "2 mentions"
  end

  def test_initialized_host_builds_both_themes_without_reading_the_host_jekyll_site
    FileUtils.mkdir_p(File.join(@root, "_plugins"))
    File.write(File.join(@root, "_plugins", "unrelated.rb"), 'raise "host plugin must not load"')
    File.write(File.join(@root, "_config.yml"), "title: Unrelated Jekyll site\n")
    File.write(File.join(@root, "private.html"), "host-secret-marker")
    File.write(File.join(@root, "website", "docs", "private.md"), "private-note-marker")
    %w[minimal docs].each do |theme|
      build(theme:, baseurl: "/project")
      html = File.read(File.join(@runtime.destination, "index.html"))
      assert_includes html, "Welcome"
      assert_includes html, "/project/assets/website/"
      refute File.exist?(File.join(@runtime.destination, "private.html"))
      refute File.exist?(File.join(@runtime.destination, "private.md"))
      output = Dir.glob(File.join(@runtime.destination, "**", "*.{html,json,md}")).map { |file| File.read(file) }.join
      refute_includes output, "host-secret-marker"
      refute_includes output, "private-note-marker"
    end
  end

  def test_readme_examples_build_and_work_without_a_home_note
    repository = File.expand_path("../../..", __dir__)
    examples = %w[README.md README.zh-CN.md].map do |name|
      readme = File.read(File.join(repository, name))
      %w[site-config public-note].map do |id|
        match = readme.match(/<!-- example:#{id} -->\s*```[^\n]*\n(.*?)^```/m)
        refute_nil match, "missing #{id} in #{name}"
        match[1]
      end
    end
    assert_equal examples.first, examples.last
    config, markdown = examples.first
    assert_equal YAML.safe_load_file(File.join(repository, "examples", "jekyll-obsidian.yml")), YAML.safe_load(config)
    File.write(@runtime.config_path, config)
    source = File.join(@root, YAML.safe_load(config).fetch("website").fetch("source"))
    FileUtils.mkdir_p(source)
    File.write(File.join(source, "index.md"), markdown)
    %w[minimal docs].each do |theme|
      build(theme:, baseurl: "/project")
      assert_includes File.read(File.join(@runtime.destination, "index.html")), "My first public note."
    end

    File.rename(File.join(source, "index.md"), File.join(source, "hello.md"))
    %w[minimal docs].each do |theme|
      build(theme:, baseurl: "/project")
      html = Nokogiri::HTML5(File.read(File.join(@runtime.destination, "index.html")))
      assert_equal "0; url=/project/hello/", html.at_css('meta[http-equiv="refresh"]')["content"]
      assert_equal "https://example.test/project/hello/", html.at_css('link[rel="canonical"]')["href"]
      assert_equal "/project/hello/", html.at_css("main a")["href"]
      assert_includes File.read(File.join(@runtime.destination, "hello", "index.html")), "My first public note."
    end
  end

  def test_configuration_is_editable_and_cli_overrides_do_not_rewrite_it
    config = YAML.safe_load_file(@runtime.config_path)
    config["title"] = "Changed title"
    config["website"]["theme"] = "docs"
    config["website"]["source"] = "中文/my docs"
    FileUtils.mkdir_p(File.join(@root, "中文"))
    FileUtils.mv(File.join(@root, "website", "docs"), File.join(@root, "中文", "my docs"))
    File.write(@runtime.config_path, YAML.dump(config))
    before = File.binread(@runtime.config_path)
    build
    html = File.read(File.join(@runtime.destination, "index.html"))
    assert_includes html, 'class="theme-docs"'
    assert_includes html, "Changed title"
    build(theme: "minimal")
    assert_includes File.read(File.join(@runtime.destination, "index.html")), 'class="theme-minimal"'
    assert_equal before, File.binread(@runtime.config_path)
  end

  def test_failed_build_preserves_the_last_successful_site
    build
    before = tree_digest(@runtime.destination)
    File.write(File.join(@root, "website", "docs", "index.md"), "---\npublish: false\n---\nPrivate now")
    error = assert_raises(Jekyll::Errors::FatalException) { build }
    assert_includes error.message, "publish: true"
    assert_equal before, tree_digest(@runtime.destination)
    assert_empty Dir.glob(File.join(@runtime.cache_root, "site-build.*"))
  end

  def test_rebuilding_reuses_git_history_outside_the_disposable_jekyll_source
    [
      %w[init --quiet], %w[add .],
      ["-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "--quiet", "-m", "Initial notes"]
    ].each do |arguments|
      output, status = Open3.capture2e("git", "-C", @root, *arguments)
      assert status.success?, output
    end
    build
    cache = File.join(@runtime.cache_root, "git-times.json")
    assert File.file?(cache)
    timestamp = Time.at(1_000_000_000)
    File.utime(timestamp, timestamp, cache)
    build
    assert_equal timestamp, File.mtime(cache)
  end

  def test_invalid_configuration_does_not_fall_back_to_bundled_documentation
    File.write(@runtime.config_path, "website: [broken\n")
    assert_raises(JekyllObsidian::Runtime::Error) { build }
    refute File.exist?(@runtime.cache_root)
  end

  def test_jekyll_implementation_options_cannot_redirect_the_reader
    config = YAML.safe_load_file(@runtime.config_path)
    config["source"] = @root
    File.write(@runtime.config_path, YAML.dump(config))
    error = assert_raises(JekyllObsidian::Runtime::Error) { build }
    assert_includes error.message, "unsupported site configuration: source"
    refute File.exist?(@runtime.cache_root)
  end

  def test_invalid_urls_fail_before_creating_build_state
    ["https://example.test/path", "https://example.test?query", "file:///private"].each do |url|
      assert_raises(JekyllObsidian::Runtime::Error) { @runtime.build(url:) }
    end
    assert_raises(JekyllObsidian::Runtime::Error) { build(baseurl: "/../outside") }
    refute File.exist?(@runtime.cache_root)
  end

  def test_clean_only_removes_owned_output_and_keeps_content_and_configuration
    build
    user_output = File.join(@root, "_site")
    FileUtils.mkdir_p(user_output)
    File.write(File.join(user_output, "owned-by-user"), "keep")
    @runtime.clean
    refute File.exist?(@runtime.destination)
    assert File.file?(@runtime.config_path)
    assert File.file?(File.join(@root, "website", "docs", "index.md"))
    assert File.file?(File.join(user_output, "owned-by-user"))
  end

  def test_build_and_clean_reject_a_symlinked_cache
    external = File.join(@root, "external")
    FileUtils.mkdir_p(external)
    File.write(File.join(external, "keep"), "keep")
    create_test_symlink(external, @runtime.cache_root)
    assert_raises(JekyllObsidian::WorkspaceLayout::Invalid) { build }
    assert_raises(JekyllObsidian::WorkspaceLayout::Invalid) { @runtime.clean }
    assert_equal "keep", File.read(File.join(external, "keep"))
  end

  def test_init_is_idempotent_and_does_not_modify_existing_content
    before = tree_digest(@root)
    assert_empty JekyllObsidian::Initializer.run(root: @root, source: "website/docs")
    assert_equal before, tree_digest(@root)
  end

  def test_init_preflights_conflicts_before_creating_any_files
    FileUtils.remove_entry(File.join(@root, ".github"))
    FileUtils.mkdir_p(File.join(@root, ".github", "workflows"))
    workflow = File.join(@root, ".github", "workflows", "pages.yml")
    File.write(workflow, "name: My existing workflow\n")
    before = tree_digest(@root)
    assert_raises(ArgumentError) { JekyllObsidian::Initializer.run(root: @root, source: "new-docs") }
    assert_equal before, tree_digest(@root)
    refute File.exist?(File.join(@root, "new-docs"))
  end

  def test_init_accepts_crlf_without_rewriting_existing_files
    %w[.github/jekyll-obsidian.yml .github/workflows/pages.yml].each do |relative|
      path = File.join(@root, relative)
      File.binwrite(path, File.binread(path).gsub("\r\n", "\n").gsub("\n", "\r\n"))
    end
    before = tree_digest(@root)
    assert_empty JekyllObsidian::Initializer.run(root: @root, source: "website/docs")
    assert_equal before, tree_digest(@root)
  end

  def test_init_is_idempotent_with_a_unicode_source
    Dir.mktmpdir("jekyll-obsidian-unicode") do |root|
      JekyllObsidian::Initializer.run(root: root, source: "站点/文章")
      before = tree_digest(root)
      assert_empty JekyllObsidian::Initializer.run(root: root, source: "站点/文章")
      assert_equal before, tree_digest(root)
    end
  end

  def test_initializing_existing_notes_does_not_create_a_welcome_page
    FileUtils.remove_entry(File.join(@root, ".github"))
    File.write(File.join(@root, "website", "docs", "notes.md"), "existing note")
    File.unlink(File.join(@root, "website", "docs", "index.md"))
    JekyllObsidian::Initializer.run(root: @root, source: "website/docs")
    refute File.exist?(File.join(@root, "website", "docs", "index.md"))
    assert_equal "existing note", File.read(File.join(@root, "website", "docs", "notes.md"))
  end

  def test_unrelated_jekyll_sites_are_not_affected_by_loading_the_runtime
    source = File.join(@root, "other-site")
    FileUtils.mkdir_p(source)
    File.write(File.join(source, "index.html"), "unrelated site")
    site = Jekyll::Site.new(Jekyll.configuration("config" => [], "source" => source,
      "destination" => File.join(@root, "other-output"), "disable_disk_cache" => true, "quiet" => true))
    site.process
    assert_equal "unrelated site", File.read(File.join(@root, "other-output", "index.html"))
  end

  private

  def build(**options)
    result = nil
    capture_io { result = @runtime.build(url: "https://example.test", quiet: true, **options) }
    result
  end

  def tree_digest(root)
    Dir.glob(File.join(root, "**", "*"), File::FNM_DOTMATCH).select { |path| File.file?(path) }
      .sort.map { |path| [path.delete_prefix(root), Digest::SHA256.file(path).hexdigest] }
  end
end

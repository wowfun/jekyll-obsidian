# frozen_string_literal: true

module JekyllObsidian
  module DeepFreeze
    module_function

    def call(value, seen = {})
      return value if value.nil? || value == true || value == false || value.is_a?(Numeric) || value.is_a?(Symbol)
      return value if seen[value.object_id]

      seen[value.object_id] = true
      case value
      when String
        value.freeze
      when Array
        value.each { |item| call(item, seen) }
        value.freeze
      when Hash
        value.each { |key, item| call(key, seen); call(item, seen) }
        value.freeze
      when Struct
        value.each { |item| call(item, seen) }
        value.freeze
      else
        value.freeze
      end
      value
    end
  end

  module ImmutableRecord
    class << self
      def define(*members)
        Class.new(Data.define(*members)) do
          define_method(:initialize) do |**values|
            unknown = values.keys - members
            raise ArgumentError, "unknown keywords: #{unknown.join(', ')}" unless unknown.empty?

            attributes = members.to_h { |member| [member, values.fetch(member, nil)] }
            seen = {}
            attributes.each_value { |value| JekyllObsidian::DeepFreeze.call(value, seen) }
            super(**attributes)
          end
        end
      end
    end
  end

  SnapshotEntry = ImmutableRecord.define(
    :path,
    :bytes,
    :kind,
    :media_type,
    :size,
    :device,
    :inode,
    :mtime_ns,
    :first_committed_at,
    :external_document
  )

  Snapshot = ImmutableRecord.define(:entries)

  BuildConfig = ImmutableRecord.define(
    :title,
    :description,
    :lang,
    :url,
    :baseurl,
    :source,
    :syntax_profile,
    :repository,
    :edit_branch,
    :environment,
    :theme,
    :content,
    :features,
    :i18n,
    :comments,
    :analytics,
    :contacts,
    :footer,
    :navigation,
    :search,
    :feed,
    :home,
    :blog,
    :properties,
    :tag_labels,
    :tag_aliases,
    :hidden_tags,
    :html,
    :workspace_corpus_only_globs
  )

  BuildRequest = ImmutableRecord.define(:snapshot, :config, :tab_memberships, :reference_time)
  SourceSpan = ImmutableRecord.define(:start_line, :start_column, :end_line, :end_column)
  FrontMatterLink = ImmutableRecord.define(:property, :index, :target, :display, :source_span)
  Diagnostic = ImmutableRecord.define(:severity, :code, :message, :path, :span, :property)
  Relation = ImmutableRecord.define(:source_id, :target_id, :kind, :fragment, :source_span, :property)
  PageOutput = ImmutableRecord.define(:route, :content, :data)
  # Producers may set localize_content: false when their content is already
  # locale-complete. The output route still receives its language prefix.
  GeneratedFile = ImmutableRecord.define(:route, :content, :media_type, :localize_content)
  ProjectedFile = ImmutableRecord.define(:source_path, :route, :media_type, :size, :device, :inode, :mtime_ns)
  NoteOutput = ImmutableRecord.define(:id, :title, :route, :properties)
  ContentSecurityNeeds = ImmutableRecord.define(:media_sources, :frame_sources, :script_sources, :connect_sources)

  # Internal, immutable hand-off between the OFM compiler and the built-in
  # theme presenters. Keeping rendered note content and all relation-derived
  # cards here prevents presentation code from reaching back into MutableNote
  # or repeating Markdown/relation work.
  PublishedNote = ImmutableRecord.define(
    :id,
    :title,
    :route,
    :content,
    :properties,
    :display_properties,
    :markdown_source,
    :authored_text,
    :reading_time_minutes,
    :preview,
    :outline,
    :updated,
    :created,
    :content_type,
    :published_at,
    :nav_order,
    :nav_exclude,
    :directory_index,
    :has_h1,
    :presentation,
    :feature_flags,
    :content_security,
    :image_url,
    :source_url,
    :source_links,
    :topics,
    :related,
    :links,
    :backlinks,
    :embedded_by,
    :implicit_mentions,
    :corpus_only
  )

  PublishedSiteModel = ImmutableRecord.define(
    :notes,
    :notes_by_id,
    :recommendations,
    :directory_index_paths,
    :relations,
    :graph_edges,
    :graph_degrees
  )

  CommentsConfig = ImmutableRecord.define(
    :enabled,
    :configured,
    :repository,
    :repository_id,
    :category,
    :category_id,
    :language,
    :load
  )

  AnalyticsConfig = ImmutableRecord.define(:provider, :identifier, :load)

  EffectiveThemeConfig = ImmutableRecord.define(
    :theme,
    :locale,
    :features,
    :content,
    :comments,
    :analytics,
    :footer,
    :navigation,
    :home,
    :blog,
    :site,
    :reference_time,
    :url_builder
  )

  ThemeOutput = ImmutableRecord.define(
    :pages,
    :artifacts,
    :shared_files,
    :site_data,
    :feed_note_ids,
    :reserved_namespaces
  )

  BuildSuccessBase = ImmutableRecord.define(
    :pages,
    :generated_files,
    :projected_files,
    :diagnostics,
    :relations,
    :notes,
    :theme,
    :features,
    :site_data,
    :github_markdown_manifest
  )

  class BuildSuccess < BuildSuccessBase
    def success?
      true
    end
  end

  BuildFailureBase = ImmutableRecord.define(:diagnostics)

  class BuildFailure < BuildFailureBase
    def success?
      false
    end
  end
end

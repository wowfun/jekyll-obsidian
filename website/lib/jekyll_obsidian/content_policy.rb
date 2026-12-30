# frozen_string_literal: true

module JekyllObsidian
  # Owns the publication and content-classification rules for authored notes.
  # Callers resolve configuration once, then use the same policy while selecting
  # default-language notes, applying locale overlays, and classifying output.
  class ContentPolicy
    ROOT_DIRECTORY = "."
    DEFAULT_SETTINGS = DeepFreeze.call(
      "publish_by_default" => [],
      "default_type" => "page",
      "directory_tags" => {},
      "directories" => { "post" => ["blog"], "doc" => ["docs"] },
      "corpus_only_globs" => []
    )
    Resolution = ImmutableRecord.define(:policy, :diagnostics)

    class << self
      def resolve(raw)
        diagnostics = []
        settings = normalize(raw, diagnostics)
        Resolution.new(policy: new(settings), diagnostics: diagnostics)
      end

      def corpus_globs(values)
        raise ArgumentError, "corpus_only_globs must be an array of glob strings" unless values.is_a?(Array)

        values.map do |value|
          unless FrontMatter.valid_output_text?(value) && !value.strip.empty?
            raise ArgumentError, "corpus_only_globs entries must be non-empty strings"
          end
          glob = value.tr("\\", "/").delete_prefix("./").unicode_normalize(:nfc)
          if glob.empty? || glob.match?(%r{\A(?:[A-Za-z]:)?/}) || glob.split("/").include?("..")
            raise ArgumentError, "corpus_only_globs entries must be relative patterns without traversal"
          end
          # FNM_PATHNAME needs a final wildcard after ** to include descendants.
          if glob == "**"
            "**/*"
          elsif glob.end_with?("/**")
            "#{glob}/*"
          else
            glob
          end
        end.uniq
      end

      private

      def normalize(raw, diagnostics)
        unless raw.nil? || raw.is_a?(Hash)
          diagnostics << diagnostic("invalid_content_config", "content must be a mapping")
          return DEFAULT_SETTINGS
        end
        raw ||= {}
        unknown = raw.keys.map(&:to_s) - %w[publish_by_default default_type directories directory_tags corpus_only_globs]
        unknown.sort.each do |key|
          diagnostics << diagnostic("invalid_content_config", "unknown content setting #{key.inspect}")
        end

        default_type = fetch(raw, "default_type") || DEFAULT_SETTINGS.fetch("default_type")
        unless FrontMatter::CONTENT_TYPES.include?(default_type)
          diagnostics << diagnostic(
            "invalid_content_config",
            "content.default_type must be one of: #{FrontMatter::CONTENT_TYPES.join(', ')}"
          )
          default_type = DEFAULT_SETTINGS.fetch("default_type")
        end

        publish_by_default = normalize_publish_directories(raw, diagnostics)
        directory_tags = normalize_directory_tags(raw, diagnostics)
        directories = normalize_content_directories(raw, diagnostics)
        corpus_only_globs = begin
          corpus_globs(raw.fetch("corpus_only_globs") { raw.fetch(:corpus_only_globs, []) })
        rescue ArgumentError => error
          diagnostics << diagnostic("invalid_content_config", "content.#{error.message}")
          []
        end
        directories.fetch("post").product(directories.fetch("doc")).each do |post_directory, doc_directory|
          next unless directory_overlaps?(post_directory, doc_directory)

          diagnostics << diagnostic(
            "overlapping_content_directories",
            "post and doc directories overlap: #{post_directory.inspect} and #{doc_directory.inspect}"
          )
        end

        DeepFreeze.call(
          "publish_by_default" => publish_by_default,
          "default_type" => default_type,
          "directory_tags" => directory_tags,
          "directories" => directories,
          "corpus_only_globs" => corpus_only_globs
        )
      end

      def normalize_publish_directories(raw, diagnostics)
        values = if raw.key?("publish_by_default") || raw.key?(:publish_by_default)
          fetch(raw, "publish_by_default")
        else
          DEFAULT_SETTINGS.fetch("publish_by_default")
        end
        unless values.is_a?(Array)
          diagnostics << diagnostic(
            "invalid_publish_by_default",
            "content.publish_by_default must be an array"
          )
          values = []
        end
        values.filter_map do |value|
          normalize_directory(value, "content.publish_by_default", diagnostics, allow_root: true)
        end.uniq.sort
      end

      def normalize_content_directories(raw, diagnostics)
        directories = if raw.key?("directories") || raw.key?(:directories)
          fetch(raw, "directories")
        else
          DEFAULT_SETTINGS.fetch("directories")
        end
        unless directories.is_a?(Hash)
          diagnostics << diagnostic("invalid_content_directories", "content.directories must be a mapping")
          directories = {}
        end
        unknown = directories.keys.map(&:to_s) - %w[post doc]
        unknown.sort.each do |key|
          diagnostics << diagnostic(
            "invalid_content_directories",
            "unknown content directory type #{key.inspect}"
          )
        end

        %w[post doc].to_h do |type|
          values = fetch(directories, type) || []
          unless values.is_a?(Array)
            diagnostics << diagnostic(
              "invalid_content_directories",
              "content.directories.#{type} must be an array"
            )
            values = []
          end
          normalized = values.filter_map do |value|
            normalize_directory(value, "content.directories.#{type}", diagnostics, allow_root: false)
          end.uniq.sort
          [type, normalized]
        end
      end

      def normalize_directory_tags(raw, diagnostics)
        return {} unless raw.key?("directory_tags") || raw.key?(:directory_tags)

        values = fetch(raw, "directory_tags")
        unless values.is_a?(Hash)
          diagnostics << diagnostic("invalid_directory_tags", "content.directory_tags must map directories to arrays of tags")
          return {}
        end
        values.each_with_object({}) do |(directory, tags), result|
          path = normalize_directory(directory, "content.directory_tags", diagnostics, allow_root: true)
          unless tags.is_a?(Array) && tags.all? { |tag| FrontMatter.valid_output_text?(tag) && !OutputText.strip(tag).empty? }
            diagnostics << diagnostic("invalid_directory_tags", "content.directory_tags values must be arrays of non-blank tags")
            next
          end
          result[path] = tags.uniq if path
        end
      end

      def normalize_directory(value, setting, diagnostics, allow_root:)
        unless FrontMatter.valid_output_text?(value)
          diagnostics << diagnostic("invalid_content_directory", "#{setting} entries must be strings")
          return nil
        end
        return ROOT_DIRECTORY if allow_root && value == ROOT_DIRECTORY

        if value.empty? || value.start_with?("/", "\\") || value.include?("\\") || value != value.unicode_normalize(:nfc)
          diagnostics << diagnostic(
            "invalid_content_directory",
            "#{setting} entries must be normalized vault-relative POSIX directories"
          )
          return nil
        end
        segments = value.split("/", -1)
        if segments.any? { |segment| segment.empty? || segment == "." || segment == ".." }
          diagnostics << diagnostic(
            "invalid_content_directory",
            "#{setting} entries must not contain empty or traversal segments"
          )
          return nil
        end
        value
      rescue EncodingError
        diagnostics << diagnostic("invalid_content_directory", "#{setting} entries must contain valid Unicode")
        nil
      end

      def directory_overlaps?(first, second)
        left = first.downcase(:fold)
        right = second.downcase(:fold)
        left == right || left.start_with?("#{right}/") || right.start_with?("#{left}/")
      end

      def fetch(hash, key)
        hash.key?(key) ? hash[key] : hash[key.to_sym]
      end

      def diagnostic(code, message)
        Diagnostic.new(severity: :error, code: code, message: message, path: nil, span: nil)
      end
    end

    private_class_method :new

    attr_reader :settings

    def initialize(settings)
      @settings = settings
      @publish_by_default = settings.fetch("publish_by_default")
      @directories = settings.fetch("directories")
      @default_type = settings.fetch("default_type")
      @directory_tags = settings.fetch("directory_tags")
      freeze
    end

    def publish?(path, properties)
      return false if properties["publish"] == false
      return true if properties["publish"] == true

      @publish_by_default.any? { |directory| inside_directory?(path, directory) }
    end

    def classify(path, properties)
      return "page" if path == "index.md"
      return properties["content_type"] if properties["content_type"]

      directory = File.dirname(path)
      @directories.each do |type, configured|
        return type if configured.any? { |prefix| directory == prefix || directory.start_with?("#{prefix}/") }
      end
      @default_type
    end

    def tags_for(path, authored)
      inherited = @directory_tags.flat_map do |directory, tags|
        inside_directory?(path, directory) ? tags : []
      end
      (Array(authored) + inherited).uniq
    end

    private

    def inside_directory?(path, directory)
      directory == ROOT_DIRECTORY || path.start_with?("#{directory}/")
    end
  end
end

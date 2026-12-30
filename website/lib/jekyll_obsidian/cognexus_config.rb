# frozen_string_literal: true

require "tomlrb"
require_relative "workspace_layout"

module JekyllObsidian
  module CognexusConfig
    MANIFEST_PATHS = %w[.agents/config/cognexus/config.toml .cnx.toml].freeze

    module_function

    def find_manifest(workspace_root)
      MANIFEST_PATHS.each do |candidate|
        return [candidate, File.lstat(File.join(workspace_root, candidate))]
      rescue Errno::ENOENT, Errno::ENOTDIR
        next
      end
      nil
    end

    def corpus_only_globs(workspace_root:, website_source:, production:, theme:)
      manifest, stat = find_manifest(workspace_root)
      return [] unless manifest

      path = File.join(workspace_root, manifest)
      WorkspaceLayout.assert_path!(workspace_root, path, manifest)
      raise ArgumentError, "expected a regular file" unless stat.file?

      config = Tomlrb.load_file(path)
      validate_publication!(config, website_source) if production
      return [] unless BuiltInThemes.concepts?(theme)

      ContentPolicy.corpus_globs(config.fetch("corpus_only_globs", []))
    rescue Tomlrb::ParseError, SystemCallError, WorkspaceLayout::Invalid, ArgumentError => error
      raise ArgumentError, "#{manifest}: #{error.message}"
    end

    def validate_publication!(config, source)
      visibility = config["visibility"]
      unless visibility == "public"
        raise ArgumentError, "visibility=#{visibility.inspect} must be public for production builds"
      end

      roots = config.fetch("index_roots", [])
      unless roots.is_a?(Array) && roots.all? { |root| root.is_a?(String) && !root.strip.empty? }
        raise ArgumentError, "index_roots must be an array of directory names"
      end
      return if roots.empty?

      covered = roots.any? do |root|
        directory = root.tr("\\", "/").delete_suffix("/").delete_prefix("./")
        directory == "." || source == directory || source.start_with?("#{directory}/")
      end

      raise ArgumentError, "index_roots #{roots.inspect} does not cover website.source #{source.inspect}" unless covered
    end
  end
end

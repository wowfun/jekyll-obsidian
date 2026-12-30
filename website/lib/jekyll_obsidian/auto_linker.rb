# frozen_string_literal: true

require "nokogiri"
require "set"

module JekyllObsidian
  # Public-scope deterministic concept lexicon, single-pass virtual HTML
  # autolinker, and implicit-mention extractor.
  #
  # Never sees unpublished notes or private aliases: operates strictly on the
  # ContentPolicy-filtered public note set, runs directly on rendered HTML text
  # nodes (skipping code, headings, links, math, mermaid, and transclusions),
  # and never mutates explicit graph relations or degrees.
  class AutoLinker
    ASCII_STOPWORDS = Set.new(%w[
      a an as at be by do for go he if in is it me my no of on or so the to up us we
    ]).freeze

    SKIP_HTML_ANCESTORS = Set.new(%w[
      a button code h1 h2 h3 h4 h5 h6 kbd math pre samp script select style svg textarea
      website-embed website-ofm-embed website-ofm-iframe
    ]).freeze

    SKIP_HTML_CLASSES = Set.new(%w[
      math website-callout__title website-transclusion website-embed website-unresolved
    ]).freeze

    BLOCK_SNIPPET_ANCESTORS = Set.new(%w[
      p li blockquote td th dd figcaption
    ]).freeze

    MAX_SNIPPET_LENGTH = 200
    SNIPPET_CONTEXT = 60
    ELLIPSIS = "…"

    # Leave the last ASCII character before non-ASCII input for \X so it
    # can join a following combining mark. Runs map one byte per character.
    FOLD_UNITS = /[ -~]+(?=[ -~]|\z)|\X/u
    UNSPACED_LETTER = /[\p{L}&&[\p{Han}\p{Hiragana}\p{Katakana}\p{Hangul}\p{Thai}\p{Lao}\p{Khmer}\p{Myanmar}\p{Tibetan}]]/u

    # `public_notes` maps `note_id => { "aliases" => [...], "route_href" => ... }`
    def initialize(public_notes)
      @hrefs = public_notes.transform_values { |meta| meta.fetch("route_href") }
      @word_like_cache = {}
      candidates_by_folded = Hash.new { |h, k| h[k] = Set.new }

      public_notes.each do |note_id, meta|
        stem = File.basename(note_id, ".md").unicode_normalize(:nfc)
        surfaces = [stem, *Array(meta["aliases"]).map { |a| a.to_s.strip.unicode_normalize(:nfc) }]
        surfaces.each do |surface|
          next unless eligible_surface?(surface)

          folded = self.class.fold_text(surface)
          next unless eligible_folded?(folded)

          candidates_by_folded[folded] << note_id
        end
      end

      @trie = {}
      @term_count = 0
      candidates_by_folded.each do |folded, note_ids|
        next unless note_ids.size == 1

        target_id = note_ids.first
        node = @trie
        folded.each_codepoint do |cp|
          node = (node[cp] ||= {})
        end
        node[:target_id] = target_id
        @term_count += 1
      end
    end

    def empty?
      @term_count.zero?
    end

    def self.fold_text(text)
      str = text.to_s
      return str.downcase if str.ascii_only?

      out = +""
      str.scan(FOLD_UNITS) do |unit|
        out << (unit.ascii_only? ? unit.downcase : fold_non_ascii_cluster(unit))
      end
      out
    end

    def self.fold_non_ascii_cluster(cluster)
      nfc = cluster.unicode_normalize(:nfc)
      if nfc.match?(/[\uFF01-\uFF5E]/)
        mapped = nfc.each_char.map do |ch|
          cp = ch.ord
          cp.between?(0xFF01, 0xFF5E) ? (cp - 0xFEE0).chr(Encoding::UTF_8) : ch
        end.join
        mapped.unicode_normalize(:nfc).downcase(:fold)
      else
        nfc.downcase(:fold)
      end
    end

    # Decorates a rendered Nokogiri HTML fragment in-place with at most one
    # virtual concept link per unlinked target, while optionally collecting
    # per-target implicit-mention counts and snippets in the same pass.
    #
    # Returns `true` if the fragment DOM was mutated.
    def decorate_fragment!(source_id:, fragment:, existing_target_ids: [], mentions_out: nil)
      return false if empty?

      explicit = Set.new([source_id, *existing_target_ids])
      linked = explicit.dup
      text_nodes = []
      collect_linkable_text_nodes(fragment, text_nodes)
      return false if text_nodes.empty?

      snippet_blocks = {}
      mutated = false
      text_nodes.each do |text_node|
        raw = text_node.content
        next if raw.nil? || raw.bytesize < 2 || raw.strip.empty?

        matches = scan_plain_segment(source_id: source_id, raw: raw)
        next if matches.empty?

        selected = []
        matches.each do |match|
          tid = match[0]
          next if explicit.include?(tid)

          if mentions_out
            entry = mentions_out[tid]
            if entry
              entry[:count] += 1
            else
              mentions_out[tid] = {
                count: 1,
                snippet: extract_snippet(text_node, match[1], snippet_blocks)
              }
            end
          end

          next if linked.include?(tid)

          linked << tid
          selected << [tid, match[1], match[2], @hrefs.fetch(tid)]
        end
        next if selected.empty?

        replace_text_node_with_links!(text_node, raw, selected, fragment.document)
        mutated = true
      end

      mutated
    end

    private

    def collect_linkable_text_nodes(node, acc)
      node.children.each do |child|
        if child.text?
          acc << child
        elsif child.element?
          next if skip_element?(child)

          collect_linkable_text_nodes(child, acc)
        end
      end
    end

    def skip_element?(el)
      return true if SKIP_HTML_ANCESTORS.include?(el.name)
      return true if el.key?("data-math-style") || el.key?("data-website-mermaid") || el.key?("data-source-id")

      classes = el["class"]
      return false if classes.nil? || classes.empty?

      classes.split.any? { |cls| SKIP_HTML_CLASSES.include?(cls) }
    end

    def replace_text_node_with_links!(text_node, raw, selected, doc)
      container = Nokogiri::XML::DocumentFragment.new(doc)
      cursor = 0
      selected.each do |tid, raw_start, raw_end, href|
        if raw_start > cursor
          pre = raw.byteslice(cursor, raw_start - cursor)
          container.add_child(Nokogiri::XML::Text.new(pre, doc))
        end

        surface = raw.byteslice(raw_start, raw_end - raw_start)
        anchor = Nokogiri::XML::Node.new("a", doc)
        anchor["href"] = href
        anchor["class"] = "website-link website-link--autolink"
        anchor["data-note-id"] = tid
        anchor["data-autolink"] = "true"
        anchor.content = surface
        container.add_child(anchor)
        cursor = raw_end
      end
      if cursor < raw.bytesize
        tail = raw.byteslice(cursor, raw.bytesize - cursor)
        container.add_child(Nokogiri::XML::Text.new(tail, doc))
      end
      text_node.replace(container)
    end

    def eligible_surface?(surface)
      !surface.empty? && surface.length >= 2
    end

    def eligible_folded?(folded)
      return false if folded.length < 2
      return false if folded.match?(/\A\d+\z/)
      return false if folded.ascii_only? && ASCII_STOPWORDS.include?(folded)

      true
    end

    # Returns array of `[target_id, raw_byte_start, raw_byte_end]` tuples using
    # leftmost-longest matching against the compiled codepoint trie.
    def scan_plain_segment(source_id:, raw:)
      return scan_ascii_segment(source_id, raw) if raw.ascii_only?

      scan_unicode_segment(source_id, raw)
    end

    def scan_ascii_segment(source_id, raw)
      folded = raw.downcase
      len = folded.bytesize
      return [] if len < 2

      results = []
      i = 0
      trie = @trie

      while i < len
        node = trie[folded.getbyte(i)]
        if node
          best_tid = nil
          best_end = 0
          j = i
          while node
            if (tid = node[:target_id]) && tid != source_id
              end_pos = j + 1
              if ascii_boundary_ok?(folded, i, end_pos, len)
                best_tid = tid
                best_end = end_pos
              end
            end
            j += 1
            break if j >= len

            node = node[folded.getbyte(j)]
          end

          if best_tid
            results << [best_tid, i, best_end]
            i = best_end
            next
          end
        end
        i += 1
      end

      results
    end

    def scan_unicode_segment(source_id, raw)
      cps = []
      char_to_raw_byte = []
      byte_offset = 0
      raw.scan(FOLD_UNITS) do |unit|
        if unit.ascii_only?
          unit.downcase.each_byte do |byte|
            cps << byte
            char_to_raw_byte << byte_offset
            byte_offset += 1
          end
        else
          self.class.fold_non_ascii_cluster(unit).each_codepoint do |cp|
            cps << cp
            char_to_raw_byte << byte_offset
          end
          byte_offset += unit.bytesize
        end
      end
      char_to_raw_byte << raw.bytesize

      f_len = cps.length
      return [] if f_len < 2

      results = []
      i = 0
      trie = @trie

      while i < f_len
        if i.positive? && char_to_raw_byte[i - 1] == char_to_raw_byte[i]
          i += 1
          next
        end

        node = trie[cps[i]]
        if node
          best_tid = nil
          best_end = 0
          j = i
          while node
            if (tid = node[:target_id]) && tid != source_id
              end_char = j + 1
              if (end_char == f_len || char_to_raw_byte[end_char - 1] != char_to_raw_byte[end_char]) &&
                 unicode_boundary_ok?(cps, i, end_char, f_len)
                best_tid = tid
                best_end = end_char
              end
            end
            j += 1
            break if j >= f_len

            node = node[cps[j]]
          end

          if best_tid
            raw_start = char_to_raw_byte[i]
            raw_end = char_to_raw_byte[best_end] || raw.bytesize
            results << [best_tid, raw_start, raw_end]
            i = best_end
            next
          end
        end
        i += 1
      end

      results
    end

    def ascii_boundary_ok?(folded, start_pos, end_pos, len)
      if ascii_word_byte?(folded.getbyte(start_pos)) && start_pos.positive?
        return false if ascii_word_byte?(folded.getbyte(start_pos - 1))
      end
      if ascii_word_byte?(folded.getbyte(end_pos - 1)) && end_pos < len
        return false if ascii_word_byte?(folded.getbyte(end_pos))
      end
      true
    end

    def ascii_word_byte?(b)
      (b >= 97 && b <= 122) || (b >= 48 && b <= 57) || b == 95
    end

    def unicode_boundary_ok?(cps, start_char, end_char, f_len)
      if word_like_cp?(cps[start_char]) && start_char.positive?
        return false if word_like_cp?(cps[start_char - 1])
      end
      if word_like_cp?(cps[end_char - 1]) && end_char < f_len
        return false if word_like_cp?(cps[end_char])
      end
      true
    end

    def word_like_cp?(cp)
      return ascii_word_byte?(cp) if cp < 128

      cached = @word_like_cache[cp]
      return cached unless cached.nil?

      char = cp.chr(Encoding::UTF_8)
      @word_like_cache[cp] = char.match?(/[\p{L}\p{M}\p{Nd}]/u) && !char.match?(UNSPACED_LETTER)
    end

    # Index each block once, before any of its matching text nodes are replaced.
    # The byte offsets distinguish the real match from earlier code or link text.
    def extract_snippet(node, byte_start, blocks)
      block = node.ancestors.find { |parent| BLOCK_SNIPPET_ANCESTORS.include?(parent.name) }
      text, offsets = blocks[block || node] ||= begin
        source = +""
        positions = {}
        (block ? block.xpath(".//text()") : [node]).each do |child|
          positions[child] = source.bytesize
          source << child.content
        end
        [source, positions]
      end

      # Bound work per mention even for a paragraph full of distinct concepts.
      # Four bytes per Unicode character cover the window. Only the outer
      # edges can split UTF-8 characters, since the match starts on a boundary.
      pos = offsets.fetch(node) + byte_start
      radius = MAX_SNIPPET_LENGTH * 4
      start = [pos - radius, 0].max
      before = text.byteslice(start...pos).scrub("").gsub(/\s+/, " ").lstrip
      after = text.byteslice(pos, radius).scrub("").gsub(/\s+/, " ").rstrip
      return before + after if start.zero? && pos + radius >= text.bytesize && before.size + after.size <= MAX_SNIPPET_LENGTH

      prefix = if start.positive? || before.size > SNIPPET_CONTEXT
        ELLIPSIS + (before[-SNIPPET_CONTEXT..] || before)
      else
        before
      end
      remaining = MAX_SNIPPET_LENGTH - prefix.size
      return prefix + after if pos + radius >= text.bytesize && after.size <= remaining

      prefix + after[0, remaining - ELLIPSIS.size].rstrip + ELLIPSIS
    end
  end
end

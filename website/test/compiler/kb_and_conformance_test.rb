# frozen_string_literal: true

require "test_helper"
require "nokogiri"

class KbAndConformanceTest < Minitest::Test
  def test_explicit_source_prefix_resolves_once_and_never_falls_back_to_same_basename
    result = compile(
      note("a/Node.md", "---\npublish: false\n---\n# Private A"),
      note("b/Node.md", "---\npublish: true\n---\n# Public B"),
      note("Term.md", "---\npublish: true\n---\n# Term"),
      note("Caller.md", "---\npublish: true\n---\n# Caller\n[[docs/Term]] and [[docs/a/Node]] and [[docs/b/Node|Explicit B]]."),
      source: "docs",
      theme: "kb"
    )
    assert result.success?, result.diagnostics.map(&:message).join("\n")

    targets = result.relations.select { |r| r.source_id == "Caller.md" }.map(&:target_id).sort
    assert_equal ["Term.md", "b/Node.md"], targets
    html = page(result, "/Caller/").content
    assert_includes html, 'data-note-id="Term.md"'
    assert_includes html, 'data-note-id="b/Node.md"'
    assert_includes html, "website-link--unresolved"
  end

  def test_unresolved_paths_and_labels_are_not_prose_mentions
    result = compile(
      note("a/Node.md", "---\npublish: false\n---\nPrivate."),
      note("b/Node.md", "---\npublish: true\n---\nPublic."),
      note("Caller.md", "---\npublish: true\n---\n[[docs/a/Node]] and [[Missing|Node]]."),
      source: "docs",
      theme: "kb"
    )
    assert result.success?, result.diagnostics.map(&:message).join("\n")
    fragment = Nokogiri::HTML5.fragment(page(result, "/Caller/").content)
    assert_equal ["docs/a/Node", "Node"], fragment.css(".website-unresolved").map(&:text)
    assert_empty fragment.css("a")
    assert_empty page(result, "/b/Node/").data.dig("website", "implicit_mentions")
  end

  def test_autolinks_skip_explicit_targets_and_count_repeat_mentions
    # 1. Multibyte emoji + CJK + existing wikilink idempotency
    result = compile(
      note("Alpha.md", "---\npublish: true\ndescription: Alpha concept.\n---\nAlpha body."),
      note("Auto Link.md", "---\npublish: true\naliases:\n  - 自动补链\ndescription: Auto link mechanism.\n---\nAuto link body."),
      note("Note.md", "---\npublish: true\n---\n😀汉[[Alpha]] 后文提及自动补链，再次提及自动补链。\n"),
      source: "docs",
      theme: "kb"
    )
    assert result.success?, result.diagnostics.map(&:message).join("\n")
    frag1 = Nokogiri::HTML5.fragment(page(result, "/Note/").content)
    autolinks1 = frag1.css('a[data-autolink="true"]')
    assert_equal 1, autolinks1.size
    assert_equal "Auto Link.md", autolinks1.first["data-note-id"]
    assert_equal "自动补链", autolinks1.first.text
    auto_mentions = page(result, "/Auto%20Link/").data.dig("website", "implicit_mentions")
    assert_equal 1, auto_mentions.size
    assert_equal 2, auto_mentions.first.fetch("count")
  end

  def test_autolinks_preserve_unicode_surfaces_across_normalization_and_case_folding
    result = compile(
      note("Café.md", "---\npublish: true\n---\nCoffeehouse concept."),
      note("Straßenbahn.md", "---\npublish: true\n---\nTramway concept."),
      note("İstanbul.md", "---\npublish: true\n---\nCity concept."),
      note("Phở.md", "---\npublish: true\n---\nVietnamese noodle concept."),
      note("Note.md", "---\npublish: true\n---\nLine1\r\nDecomposed Cafe\u0301 meets STRASSENBAHN in İSTANBUL with Pho\u0309\u031b.\r\n"),
      source: "docs",
      theme: "kb"
    )
    assert result.success?, result.diagnostics.map(&:message).join("\n")
    frag2 = Nokogiri::HTML5.fragment(page(result, "/Note/").content)
    autolinks2 = frag2.css('a[data-autolink="true"]').map { |a| [a["data-note-id"], a.text] }
    assert_equal [
      ["Café.md", "Cafe\u0301"],
      ["Straßenbahn.md", "STRASSENBAHN"],
      ["İstanbul.md", "İSTANBUL"],
      ["Phở.md", "Pho\u0309\u031b"]
    ], autolinks2
  end

  def test_auto_links_respect_unicode_word_boundaries_and_unspaced_text
    terms = %w[кот λογ نور भारत Kyiv 知識]
    linker = JekyllObsidian::AutoLinker.new(terms.to_h { |term| ["#{term}.md", { "route_href" => "/#{term}/" }] })
    prose = "котик скот λογικός πρόλογ نوران منور भारतीय अभारत Kyiv٢ Kyiv๙. КОТ λογ نور भारत Kyiv 知識体系"
    fragment = Nokogiri::HTML5.fragment("<p>#{prose}</p>")
    mentions = {}
    linker.decorate_fragment!(source_id: "Source.md", fragment: fragment, mentions_out: mentions)
    assert_equal prose, fragment.text
    assert_equal %w[КОТ λογ نور भारत Kyiv 知識], fragment.css("a").map(&:text)
    assert_equal [1] * terms.size, mentions.values.map { |mention| mention.fetch(:count) }
  end

  def test_longest_match_respects_word_boundaries_private_aliases_and_code
    result = compile(
      note("导向图.md", "---\npublish: true\n---\nShort concept."),
      note("力导向图谱.md", "---\npublish: true\n---\nLong concept."),
      note("AI.md", "---\npublish: true\n---\nArtificial intelligence."),
      note("Secret.md", "---\npublish: false\naliases:\n  - SecretAlias\n---\nPrivate."),
      note("Note.md", "---\npublish: true\n---\nMAIN 模块采用力导向图谱渲染 AI 网络，SecretAlias 绝不泄露。\n\n```rust\nlet x = \"AI\";\n"),
      source: "docs",
      theme: "kb"
    )
    assert result.success?, result.diagnostics.map(&:message).join("\n")
    frag3 = Nokogiri::HTML5.fragment(page(result, "/Note/").content)
    autolinks3 = frag3.css('a[data-autolink="true"]').map { |a| [a["data-note-id"], a.text] }
    assert_equal [["力导向图谱.md", "力导向图谱"], ["AI.md", "AI"]], autolinks3
    assert_empty frag3.css('pre a[data-autolink="true"]')
    assert_empty frag3.css('code a[data-autolink="true"]')
  end

  def test_mentions_show_the_matched_prose_even_when_the_same_term_appears_in_code
    result = compile(
      note("Alpha.md", "---\npublish: true\n---\nFirst concept."),
      note("Beta.md", "---\npublish: true\n---\nSecond concept."),
      note("Survey.md", "---\npublish: true\n---\n`Alpha` #{'中文 ' * 150}near *Alpha* #{'more ' * 90}then Beta."),
      theme: "kb"
    )

    assert result.success?, result.diagnostics.map(&:message).join("\n")
    { "Alpha" => "near Alpha", "Beta" => "then Beta." }.each do |title, phrase|
      mention = page(result, "/#{title}/").data.dig("website", "implicit_mentions").first
      assert_includes mention.fetch("snippet"), phrase
      assert_operator mention.fetch("snippet").length, :<=, 200
    end
  end

  def test_autolinker_skips_math_transclusions_and_handles_horizontal_rules_and_unclosed_backticks
    result = compile(
      note("Alpha.md", "---\npublish: true\n---\nAlpha definition mentioning Beta."),
      note("Beta.md", "---\npublish: true\n---\nBeta body."),
      note("Host.md", <<~MD),
        ---
        publish: true
        ---
        Inline math $Alpha + Beta$ and display math:

        $$
        Alpha \\to Beta
        $$

        ---

        ![[Alpha]]

        Prose after horizontal rule mentions Alpha once and `unclosed backtick then Beta in prose.
      MD
      source: "docs",
      theme: "kb"
    )
    assert result.success?, result.diagnostics.map(&:message).join("\n")

    host_html = page(result, "/Host/").content
    frag = Nokogiri::HTML5.fragment(host_html)

    # KaTeX spans must never receive autolinks
    assert_empty frag.css('[data-math-style] a[data-autolink="true"]')
    assert_empty frag.css('.math a[data-autolink="true"]')

    # An unclosed backtick after a horizontal rule leaves the trailing prose linkable.
    beta_links = frag.css('a[data-autolink="true"][data-note-id="Beta.md"]')
    assert_equal 1, beta_links.size

    # Transcluded note Alpha renders as transclusion and must NOT introduce autolinks or self-links into Host
    refute_empty frag.css('.website-transclusion')
    assert_empty frag.css('.website-transclusion a[data-autolink="true"]')

    # Explicit embed ![[Alpha]] keeps Alpha out of Host's autolinks and out of Alpha's implicit mentions from Host
    assert_empty frag.css('a[data-autolink="true"][data-note-id="Alpha.md"]')
    alpha_mentions = page(result, "/Alpha/").data.dig("website", "implicit_mentions")
    assert_empty alpha_mentions
  end

  def test_category_ids_stay_unique_when_a_name_includes_a_generated_suffix
    result = compile(
      note("Note.md", "---\npublish: true\ncategories: [a b, a-b, a-b-2]\n---\nA note."),
      theme: "kb"
    )
    assert result.success?, result.diagnostics.map(&:message).join("\n")
    groups = page(result, "/").data.dig("website", "theme_data", "kb_groups")
    assert_equal %w[cat-a-b cat-a-b-2 cat-a-b-2-2], groups.map { |group| group.fetch("anchor") }
  end

  def test_plain_category_resolves_without_a_sibling_wiki_link
    result = compile(
      note("topics/Core.md", "---\npublish: true\n---\n# Core principles"),
      note("Plain.md", "---\npublish: true\ncategories: [core, Core principles]\n---\nA note."),
      theme: "kb"
    )
    assert result.success?, result.diagnostics.map(&:message).join("\n")
    members = page(result, "/topics/Core/").data.dig("website", "theme_data", "category_members")
    assert_equal ["Plain.md"], members.map { |member| member.fetch("id") }
    groups = page(result, "/").data.dig("website", "theme_data", "kb_groups")
    assert_equal ["/topics/Core/"], groups.reject { |group| group["is_general"] }.map { |group| group["url"] }
    assert_empty result.relations
  end

  def test_ambiguous_plain_category_does_not_inherit_another_notes_explicit_target
    result = compile(
      note("one/Core.md", "---\npublish: true\n---\n# Core"),
      note("two/Core.md", "---\npublish: true\n---\n# Core"),
      note("Linked.md", "---\npublish: true\ncategories: [\"[[one/Core]]\"]\n---\nLinked."),
      note("Plain.md", "---\npublish: true\ncategories: [Core]\n---\nPlain."),
      theme: "kb"
    )
    assert result.success?, result.diagnostics.map(&:message).join("\n")
    members = page(result, "/one/Core/").data.dig("website", "theme_data", "category_members")
    assert_equal ["Linked.md"], members.map { |member| member.fetch("id") }
    assert_empty page(result, "/two/Core/").data.dig("website", "theme_data", "category_members")
    assert_equal [{ "name" => "Core" }], page(result, "/Plain/").data.dig("website", "theme_data", "category_links")
  end

  def test_kb_theme_renders_concept_atlas_categories_virtual_autolinks_and_preserves_explicit_degrees
    result = compile(
      note("Core Concept.md", "---\npublish: true\ndescription: Foundational cognitive primitive.\n---\n# Core Concept\n\nCore concept body."),
      note("Auto Link.md", "---\npublish: true\naliases:\n  - Virtual Link\ndescription: Deterministic first-mention concept linker.\ncategories:\n  - \"[[Core Concept]]\"\n---\nConnects prose to [[Core Concept]]."),
      note("Plain Categorized.md", "---\npublish: true\ncategories:\n  - Core Concept\n  - C++\n  - C#\n---\nPlain category note."),
      note("Synthetic Clippings.md", "---\npublish: true\ncorpus_only: true\n---\nA synthesis note mentioning Virtual Link in unlinked prose."),
      theme: "kb",
      source: "docs"
    )
    assert result.success?, result.diagnostics.map(&:message).join("\n")

    # kb defaults tags feature to false
    assert_equal false, result.features.fetch("tags")
    refute result.pages.any? { |p| p.route == "/tags/" }

    atlas = page(result, "/")
    assert_equal "kb-home", atlas.data.dig("website", "kind")
    assert_equal "website-kb", atlas.data.fetch("layout")
    corpus = atlas.data.dig("website", "theme_data", "kb_corpus_cards")
    assert_equal ["Synthetic Clippings.md"], corpus.map { |entry| entry.fetch("id") }

    sidebar = result.site_data.fetch("kb_sidebars").fetch("en")
    assert_equal ["Synthetic Clippings.md"], sidebar.fetch("corpus").map { |entry| entry.fetch("id") }
    refute_empty sidebar.fetch("groups")
    result.pages.each do |output|
      data = output.data.dig("website", "theme_data")
      refute data.key?("kb_sidebar_groups")
      refute data.key?("kb_corpus_entries")
    end

    # 404 page omits full home-only kb_groups / kb_corpus_cards
    not_found = page(result, "/404.html")
    assert_nil not_found.data.dig("website", "theme_data", "kb_groups")
    assert_nil not_found.data.dig("website", "theme_data", "kb_corpus_cards")

    # Plain "Core Concept" merges into "[[Core Concept]]" group, and colliding slugs ("C++", "C#") get distinct anchors
    groups = atlas.data.dig("website", "theme_data", "kb_groups")
    core_groups = groups.select { |g| g.fetch("name") == "Core Concept" }
    assert_equal 1, core_groups.size
    assert_equal ["Auto Link.md", "Plain Categorized.md"], core_groups.first.fetch("entries").map { |e| e.fetch("id") }.sort
    anchors = groups.map { |g| g.fetch("anchor") }
    assert_equal anchors.uniq, anchors, "Category anchors must be unique: #{anchors.inspect}"

    # Leading H1 in Core Concept is extracted into lead_h1_html with note-title class and preserved id
    core_page = page(result, "/Core%20Concept/")
    lead_h1 = core_page.data.dig("website", "theme_data", "lead_h1_html")
    assert_includes lead_h1, '<h1 '
    assert_includes lead_h1, 'note-title'
    refute_includes core_page.content, "<h1"

    members = core_page.data.dig("website", "theme_data", "category_members")
    assert_equal ["Auto Link.md", "Plain Categorized.md"], members.map { |m| m.fetch("id") }.sort

    # corpus_only: true is registered and excluded from display_properties
    clipping_page = page(result, "/Synthetic%20Clippings/")
    assert_equal true, clipping_page.data.dig("website", "theme_data", "is_corpus_only")
    assert_empty clipping_page.data.dig("website", "display_properties")
    clipping_html = clipping_page.content
    assert_includes clipping_html, 'data-note-id="Auto Link.md"'
    assert_includes clipping_html, 'data-autolink="true"'
    refute_includes clipping_html, 'data-note-id="Synthetic Clippings.md"'

    auto_page = page(result, "/Auto%20Link/")
    mentions = auto_page.data.dig("website", "implicit_mentions")
    assert_equal ["Synthetic Clippings.md"], mentions.map { |m| m.fetch("id") }

    # Virtual autolinks must NEVER inflate graph degrees
    graph = generated_json(result, "/assets/website/graph.v1.json")
    degrees = graph.fetch("nodes").to_h { |n| [n.fetch("id"), n.fetch("degree")] }
    assert_equal 0, degrees.fetch("Synthetic Clippings.md")
    assert_equal 1, degrees.fetch("Auto Link.md")
  end

  def test_relations_off_suppresses_mentions_and_keeps_corpus_classification
    # relations: false disables implicit_mentions and prevents empty context rail
    r_no_rel = compile(
      note("Alpha.md", "---\npublish: true\n---\nAlpha concept."),
      note("Notes/Clipping.md", "---\npublish: true\n---\nMentions Alpha here."),
      theme: "kb",
      features: { "relations" => false, "graph" => false, "outline" => false },
      content: { "corpus_only_globs" => ["Notes/**"] }
    )
    assert r_no_rel.success?, r_no_rel.diagnostics.map(&:message).join("\n")
    alpha_page = page(r_no_rel, "/Alpha/")
    assert_empty alpha_page.data.dig("website", "implicit_mentions")
    assert_equal false, alpha_page.data.dig("website", "has_context")
    assert_equal true, page(r_no_rel, "/Notes/Clipping/").data.dig("website", "theme_data", "is_corpus_only")

    r_root_ws = compile(
      note("Alpha.md", "---\npublish: true\n---\nAlpha concept."),
      note("Notes/Clipping.md", "---\npublish: true\n---\nMentions Clipping and Alpha."),
      note("Caller.md", "---\npublish: true\n---\nMentions Clipping and Alpha."),
      theme: "kb",
      source: ".",
      workspace_corpus_only_globs: ["Notes/**"]
    )
    assert r_root_ws.success?, r_root_ws.diagnostics.map(&:message).join("\n")
    assert_equal true, page(r_root_ws, "/Notes/Clipping/").data.dig("website", "theme_data", "is_corpus_only")
    caller_html = page(r_root_ws, "/Caller/").content
    assert_includes caller_html, 'data-note-id="Alpha.md"'
    refute_includes caller_html, 'data-note-id="Notes/Clipping.md"'
  end

  def test_kb_tags_opt_in_publishes_the_tags_route
    r_tags = compile(
      note("Alpha.md", "---\npublish: true\ntags:\n  - core\n---\nAlpha concept."),
      theme: "kb",
      features: { "tags" => true }
    )
    assert r_tags.success?, r_tags.diagnostics.map(&:message).join("\n")
    assert r_tags.pages.any? { |p| p.route == "/tags/" }
    assert_equal "/tags/", page(r_tags, "/Alpha/").data.dig("website", "routes", "tags")
  end

  def test_corpus_only_requires_a_boolean
    r_bad = compile(
      note("Bad.md", "---\npublish: true\ncorpus_only: \"yes\"\n---\nBad."),
      theme: "kb"
    )
    refute r_bad.success?
    assert r_bad.diagnostics.any? { |d| d.code == "invalid_property" && d.message.include?("corpus_only") }
  end

  def test_kb_implicit_mentions_are_capped_per_target
    sources = (1..35).map do |i|
      note(format("s%02d.md", i), "---\npublish: true\ncorpus_only: true\n---\n#{'Alpha ' * (i > 30 ? 3 : 1)}")
    end
    result = compile(
      note("Alpha.md", "---\npublish: true\n---\nTarget concept."),
      *sources,
      theme: "kb"
    )
    assert result.success?, result.diagnostics.map(&:message).join("\n")
    mentions = page(result, "/Alpha/").data.dig("website", "implicit_mentions")
    assert_equal 30, mentions.size
    # Higher-count sources (s31..s35 with count 3) rank ahead of count-1 sources
    assert_equal %w[s31.md s32.md s33.md s34.md s35.md], mentions.first(5).map { |m| m.fetch("id") }
  end

  def test_kb_i18n_preserves_atlas_navigation_label
    result = compile(
      note("Alpha.md", "---\npublish: true\n---\nAlpha concept."),
      locale_manifest("_locale.yml", "name: English\n"),
      locale_manifest("_translations/zh-CN/_locale.yml", "name: 简体中文\nmessages:\n  atlas: 知识图谱\n"),
      note("_translations/zh-CN/Alpha.md", "---\ntitle: 阿尔法\n---\n概念。"),
      theme: "kb", title: "", baseurl: "/kb",
      i18n: { "enabled" => true, "locales" => %w[en zh-CN] }
    )
    assert result.success?, result.diagnostics.map(&:message).join("\n")
    en_home = page(result, "/")
    zh_home = page(result, "/zh-CN/")
    sidebars = result.site_data.fetch("kb_sidebars")
    en_entry = sidebars.dig("en", "groups", 0, "entries", 0)
    zh_entry = sidebars.dig("zh-CN", "groups", 0, "entries", 0)
    assert_equal ["Alpha", "/kb/Alpha/"], en_entry.values_at("title", "url")
    assert_equal ["阿尔法", "/kb/zh-CN/Alpha/"], zh_entry.values_at("title", "url")
    assert_equal "Atlas", en_home.data.fetch("title")
    assert_equal "知识图谱", zh_home.data.fetch("title")
    assert_equal "Atlas", en_home.data.dig("website", "navigation").first.fetch("label")
    assert_equal "知识图谱", zh_home.data.dig("website", "navigation").first.fetch("label")
  end
end

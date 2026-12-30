# frozen_string_literal: true

require "test_helper"

class GraphBudgetsTest < Minitest::Test
  def test_global_graph_fits_the_fetch_limit_after_serialization_and_localization
    # Fill the byte budget before reaching the node limit. The default graph
    # needs space for its schema and newline, and translated URLs need more.
    tags = 18.times.map { |i| "item#{i}#{'a' * 120}" }
    notes = 220.times.map do |i|
      note("n#{i}.md", "---\npublish: true\ntags: #{JSON.generate(tags + ['abcdefghi'])}\n---\n# Page #{i}\n")
    end
    result = compile(*notes, locale_manifest("_locale.yml", "name: English\n"),
      locale_manifest("_translations/zh-CN/_locale.yml", "name: 简体中文\n"),
      theme: "kb", i18n: { "enabled" => true, "locales" => %w[en zh-CN] })
    assert result.success?, result.diagnostics.map(&:message).join("\n")

    { "" => "/n0/", "i18n/zh-CN/" => "/zh-CN/n0/" }.each do |prefix, url|
      file = result.generated_files.find { |item| item.route == "/assets/website/#{prefix}graph.v1.json" }
      assert_operator file.content.bytesize, :<=, JekyllObsidian::GraphBudget::GLOBAL_BYTES, file.route
      graph = JSON.parse(file.content)
      assert_equal "partial", graph.fetch("status")
      assert_equal 220, graph.fetch("total_nodes")
      assert_equal url, graph.fetch("nodes").first.fetch("url")
    end
  end

  def test_high_degree_hubs_publish_bounded_partial_local_and_global_graphs
    children = (1..1_000).map { |i| note("n#{i}.md", "---\npublish: true\n---\n# #{'Long label ' * 40}#{i}\n\n[[index]]") }
    result = compile(note("index.md", "---\npublish: true\n---\n# Hub"), *children)
    assert result.success?, result.diagnostics.map(&:message).join("\n")

    local = page(result, "/").data.dig("website", "local_graph")
    assert_equal "partial", local.fetch("status")
    assert_operator local.fetch("nodes").size, :<=, 32
    assert_operator local.fetch("edges").size, :<=, 64
    assert_operator JSON.generate(local).bytesize, :<=, 65_536
    assert_equal 1_001, local.fetch("total_nodes")
    assert_includes local.fetch("nodes").map { |node| node.fetch("id") }, "index.md"

    graph = generated_json(result, "/assets/website/graph.v1.json")
    assert_equal "partial", graph.fetch("status")
    assert_equal 1_001, graph.fetch("total_nodes")
    assert_equal 250, graph.fetch("nodes").size
    assert_operator graph.fetch("edges").size, :<=, 1_000
    assert_equal 524_288, JekyllObsidian::GraphBudget::GLOBAL_BYTES
    assert_operator JSON.generate(graph).bytesize, :<=, JekyllObsidian::GraphBudget::GLOBAL_BYTES
    assert_includes graph.fetch("nodes").map { |node| node.fetch("id") }, "index.md"

    stats_only = JekyllObsidian::GraphBudget.prune(
      nodes: graph.fetch("nodes"),
      edges: graph.fetch("edges"),
      max_nodes: 0,
      max_edges: 0,
      max_bytes: 32
    )
    assert_equal "stats_only", stats_only.fetch("status")
    assert_empty stats_only.fetch("nodes")
    assert_empty stats_only.fetch("edges")
  end

  def test_local_graph_retains_highest_vault_wide_degree_hubs_over_alphabetical_leaves
    # Focal note links to 40 neighbors; late-alphabetical z_hub1 and z_hub2 have
    # much higher vault-wide degree than leaves a01..a38 and MUST be retained.
    leaves = (1..38).map { |i| note(format("a%02d.md", i), "---\npublish: true\n---\n[[focal]]") }
    satellites = (1..8).map { |i| note("sat#{i}.md", "---\npublish: true\n---\n[[z_hub1]] [[z_hub2]]") }
    hub1 = note("z_hub1.md", "---\npublish: true\n---\n[[focal]]")
    hub2 = note("z_hub2.md", "---\npublish: true\n---\n[[focal]]")
    focal = note("focal.md", "---\npublish: true\n---\nFocal concept.")

    result = compile(focal, hub1, hub2, *leaves, *satellites)
    assert result.success?, result.diagnostics.map(&:message).join("\n")

    local = page(result, "/focal/").data.dig("website", "local_graph")
    kept_ids = local.fetch("nodes").map { |n| n.fetch("id") }
    assert_equal "partial", local.fetch("status")
    assert_equal 32, kept_ids.size
    assert_includes kept_ids, "focal.md"
    assert_includes kept_ids, "z_hub1.md"
    assert_includes kept_ids, "z_hub2.md"
  end

  def test_prune_deduplicates_nodes_and_filters_dangling_edges_before_totals
    # Duplicate nodes and dangling edges must not inflate total_nodes/total_edges;
    # self-loops stay out of degree/local_graph adjacency while preserving global graph contract.
    pruned = JekyllObsidian::GraphBudget.prune(
      nodes: [
        { "id" => "A", "title" => "Alpha", "url" => "/a/" },
        { "id" => "A", "title" => "Alpha Dup", "url" => "/a/" },
        { "id" => "B", "title" => "Beta", "url" => "/b/" }
      ],
      edges: [
        { "source" => "A", "target" => "A", "kind" => "link", "count" => 1 },
        { "source" => "A", "target" => "B", "kind" => "link", "count" => 2 },
        { "source" => "A", "target" => "Missing", "kind" => "link", "count" => 1 }
      ],
      max_nodes: 32,
      max_edges: 64,
      max_bytes: 65_536
    )
    assert_equal "complete", pruned.fetch("status")
    assert_equal 2, pruned.fetch("total_nodes")
    assert_equal 2, pruned.fetch("total_edges")
    node_a = pruned.fetch("nodes").find { |n| n.fetch("id") == "A" }
    assert_equal 1, node_a.fetch("degree")
    assert_equal 2, pruned.fetch("edges").size
    refute pruned.fetch("edges").any? { |e| e.fetch("target") == "Missing" }
  end

  def test_local_pruning_fills_missing_degrees_and_keeps_unpruned_totals
    nodes = %w[a b c d].map { |id| { "id" => id } }
    edges = %w[b c d].map { |id| { "source" => "a", "target" => id, "kind" => "link" } }
    result = JekyllObsidian::GraphBudget.prune_local(nodes:, edges:, current_id: "a", max_nodes: 2)
    assert_equal [4, 3], result.values_at("total_nodes", "total_edges")
    assert_equal [["a", 3], ["b", 1]], result.fetch("nodes").map { |node| node.values_at("id", "degree") }
    assert_equal ["b"], result.fetch("edges").map { |edge| edge.fetch("target") }
    refute nodes.first.key?("degree")
  end

  def test_edge_budget_favors_a_bridge_over_a_stronger_redundant_edge
    nodes = %w[A B C D].map { |id| { "id" => id, "title" => id, "url" => "/#{id}/" } }
    edges = [%w[A B], %w[B C], %w[A C], %w[C D]].map.with_index do |(source, target), i|
      { "source" => source, "target" => target, "kind" => "link", "count" => 4 - i }
    end
    graph = { nodes:, edges:, max_nodes: 4, max_bytes: 65_536 }
    pruned = JekyllObsidian::GraphBudget.prune(**graph, max_edges: 3)
    assert_equal edges.values_at(0, 1, 3), pruned.fetch("edges")
    assert_empty JekyllObsidian::GraphBudget.prune(**graph, max_edges: 0).fetch("edges")
    assert_empty JekyllObsidian::GraphBudget.prune_local(**graph, current_id: "A", max_edges: 0).fetch("edges")
  end

  def test_multi_hub_connectivity_and_edge_and_byte_limits
    vectors = [
      {
        id: "two_clusters_degree2_bridge_preserved",
        budget: { max_nodes: 8, max_edges: 32, max_bytes: 65_536 },
        nodes: (0..4).map { |i| { "id" => "A#{i}", "title" => "A#{i}", "url" => "/a#{i}/" } } +
          (0..4).map { |i| { "id" => "B#{i}", "title" => "B#{i}", "url" => "/b#{i}/" } } +
          [{ "id" => "Bridge", "title" => "Inter-Cluster Bridge", "url" => "/bridge/" }],
        edges: [
          %w[A0 A1], %w[A0 A2], %w[A0 A3], %w[A0 A4], %w[A1 A2], %w[A2 A3], %w[A3 A4], %w[A4 A1],
          %w[B0 B1], %w[B0 B2], %w[B0 B3], %w[B0 B4], %w[B1 B2], %w[B2 B3], %w[B3 B4], %w[B4 B1],
          %w[A0 Bridge], %w[Bridge B0]
        ].map { |u, v| { "source" => u, "target" => v, "kind" => "link", "count" => 1 } },
        assertions: {
          status: "partial", must_be_connected: true, must_include_nodes: %w[A0 B0 Bridge],
          max_node_count: 8, total_nodes: 11, total_edges: 18
        }
      },
      {
        id: "edge_budget_trims_lowest_weight_chords",
        budget: { max_nodes: 10, max_edges: 3, max_bytes: 65_536 },
        nodes: %w[A B C D].map { |id| { "id" => id, "title" => id, "url" => "/#{id.downcase}/" } },
        edges: [
          { "source" => "A", "target" => "B", "kind" => "link", "count" => 3 },
          { "source" => "B", "target" => "C", "kind" => "link", "count" => 3 },
          { "source" => "C", "target" => "D", "kind" => "link", "count" => 3 },
          { "source" => "A", "target" => "C", "kind" => "link", "count" => 1 },
          { "source" => "A", "target" => "D", "kind" => "link", "count" => 1 },
          { "source" => "B", "target" => "D", "kind" => "link", "count" => 1 }
        ],
        assertions: {
          status: "partial", must_be_connected: true, must_include_nodes: %w[A B C D],
          max_node_count: 4, max_edge_count: 3, total_nodes: 4, total_edges: 6
        }
      },
      {
        id: "tiny_byte_budget_degrades_to_stats_only",
        budget: { max_nodes: 8, max_edges: 8, max_bytes: 80 },
        nodes: [
          { "id" => "Alpha", "title" => "Alpha Long Concept Title", "url" => "/alpha/" },
          { "id" => "Beta", "title" => "Beta Long Concept Title", "url" => "/beta/" }
        ],
        edges: [{ "source" => "Alpha", "target" => "Beta", "kind" => "link", "count" => 1 }],
        assertions: {
          status: "stats_only", must_be_connected: false, must_include_nodes: [],
          max_node_count: 0, max_edge_count: 0, total_nodes: 2, total_edges: 1
        }
      },
      {
        id: "byte_budget_trims_before_node_budget",
        budget: { max_nodes: 32, max_edges: 64, max_bytes: 750 },
        nodes: [{ "id" => "Hub", "title" => "Central Cognitive Concept Hub With Long Descriptive Title", "url" => "/concepts/hub/" }] +
          (1..6).map { |i| { "id" => "N#{i}", "title" => "Peripheral Concept #{i} With Long Descriptive Title", "url" => "/concepts/n#{i}/" } },
        edges: (1..6).map { |i| { "source" => "Hub", "target" => "N#{i}", "kind" => "link", "count" => i == 1 ? 2 : 1 } },
        assertions: {
          status: "partial", must_be_connected: true, must_include_nodes: %w[Hub N1],
          max_node_count: 6, max_serialized_bytes: 750, total_nodes: 7, total_edges: 6
        }
      }
    ]

    vectors.each do |vector|
      budget = vector.fetch(:budget)
      pruned = JekyllObsidian::GraphBudget.prune(
        nodes: vector.fetch(:nodes),
        edges: vector.fetch(:edges),
        max_nodes: budget.fetch(:max_nodes),
        max_edges: budget.fetch(:max_edges),
        max_bytes: budget.fetch(:max_bytes)
      )
      assertions = vector.fetch(:assertions)
      assert_equal assertions.fetch(:status), pruned.fetch("status"), vector.fetch(:id)
      assert_equal assertions.fetch(:total_nodes), pruned.fetch("total_nodes"), vector.fetch(:id)
      assert_equal assertions.fetch(:total_edges), pruned.fetch("total_edges"), vector.fetch(:id)

      node_ids = pruned.fetch("nodes").map { |n| n.fetch("id") }
      Array(assertions[:must_include_nodes]).each do |must_id|
        assert_includes node_ids, must_id, "#{vector.fetch(:id)} missing #{must_id}"
      end
      if assertions[:max_node_count]
        assert_operator node_ids.length, :<=, assertions.fetch(:max_node_count), vector.fetch(:id)
      end
      if assertions[:max_edge_count]
        assert_operator pruned.fetch("edges").length, :<=, assertions.fetch(:max_edge_count), vector.fetch(:id)
      end
      if assertions[:max_serialized_bytes]
        assert_operator JSON.generate(pruned).bytesize, :<=, assertions.fetch(:max_serialized_bytes), vector.fetch(:id)
      end
      next unless assertions[:must_be_connected] && node_ids.length > 1

      adj = node_ids.to_h { |id| [id, []] }
      pruned.fetch("edges").each do |edge|
        u = edge.fetch("source")
        v = edge.fetch("target")
        if adj.key?(u) && adj.key?(v)
          adj[u] << v
          adj[v] << u
        end
      end
      visited = { node_ids.first => true }
      queue = [node_ids.first]
      until queue.empty?
        cur = queue.shift
        adj.fetch(cur).each do |nbr|
          next if visited[nbr]

          visited[nbr] = true
          queue << nbr
        end
      end
      assert_equal node_ids.length, visited.length, "#{vector.fetch(:id)} pruned subgraph disconnected"
    end
  end
end

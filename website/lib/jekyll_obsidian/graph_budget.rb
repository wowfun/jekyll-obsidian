# frozen_string_literal: true

require "json"

module JekyllObsidian
  module GraphBudget
    LOCAL_NODES = 32
    LOCAL_EDGES = 64
    LOCAL_BYTES = 65_536
    GLOBAL_NODES = 250
    GLOBAL_EDGES = 1_000
    GLOBAL_BYTES = 524_288
    TITLE_LENGTH = 160

    module_function

    def prune(nodes:, edges:, max_nodes:, max_edges:, max_bytes:, current_id: nil)
      bounded_graph(nodes:, edges:, current_id:, max_nodes:, max_edges:, max_bytes:, local: false)
    end

    def prune_local(nodes:, edges:, current_id:, max_nodes: LOCAL_NODES, max_edges: LOCAL_EDGES, max_bytes: LOCAL_BYTES)
      bounded_graph(nodes:, edges:, current_id:, max_nodes:, max_edges:, max_bytes:, local: true)
    end

    def bounded_graph(nodes:, edges:, current_id:, max_nodes:, max_edges:, max_bytes:, local:)
      dedup = {}
      nodes.each do |node|
        id = node.fetch("id")
        dedup[id] ||= node.dup
      end
      sorted_nodes = dedup.keys.sort.map { |id| dedup.fetch(id) }
      n_count = sorted_nodes.length
      id_to_idx = sorted_nodes.each_with_index.to_h { |node, idx| [node.fetch("id"), idx] }

      valid_edges = []
      # Local nodes normally carry their vault-wide degree already.
      need_neighbors = !local || sorted_nodes.any? { |node| !node["degree"].is_a?(Integer) }
      adj = Array.new(n_count) { [] } if need_neighbors
      edges.each do |edge|
        u = id_to_idx[edge.fetch("source")]
        v = id_to_idx[edge.fetch("target")]
        next if u.nil? || v.nil? || (local && u == v)

        valid_edges << edge
        next if u == v || !adj

        adj[u] << v
        adj[v] << u
      end

      total_nodes = n_count
      total_edges = valid_edges.length

      if total_nodes.zero? || max_nodes <= 0 || max_bytes < 64
        return stats_only_payload(current_id, total_nodes, total_edges)
      end

      adj&.each_with_index do |nbrs, idx|
        nbrs.sort!
        nbrs.uniq!
        sorted_nodes[idx]["degree"] = nbrs.length unless sorted_nodes[idx]["degree"].is_a?(Integer)
      end
      rank_degrees = sorted_nodes.map { |node| node.fetch("degree") }

      current_idx = current_id ? id_to_idx[current_id] : nil
      if n_count <= max_nodes && total_edges <= max_edges
        sorted_valid_edges = sort_edges(valid_edges)
        full = format_payload(
          status: "complete",
          current_id: current_idx ? sorted_nodes[current_idx].fetch("id") : nil,
          total_nodes: total_nodes,
          total_edges: total_edges,
          nodes: sorted_nodes,
          edges: sorted_valid_edges
        )
        return full if JSON.generate(full).bytesize <= max_bytes
      end

      cap = [max_nodes, n_count].min
      rank = ->(idx) { [current_idx == idx ? 0 : 1, -rank_degrees[idx], idx] }
      priority_order = if local
        (0...n_count).min_by(cap, &rank)
      else
        global_priority_order(adj, rank_degrees, current_idx, (0...n_count).sort_by(&rank), cap)
      end

      # Every byte-budget retry keeps a prefix of the same priority order.
      # Edges outside the largest prefix cannot affect any spanning forest.
      unless sorted_valid_edges
        retained = priority_order.to_h { |idx| [sorted_nodes[idx].fetch("id"), true] }
        valid_edges.select! { |edge| retained[edge.fetch("source")] && retained[edge.fetch("target")] }
        sorted_valid_edges = sort_edges(valid_edges)
      end
      edge_endpoints = sorted_valid_edges.map do |edge|
        [id_to_idx.fetch(edge.fetch("source")), id_to_idx.fetch(edge.fetch("target")), edge]
      end

      fit_priority_order(
        priority_order: priority_order,
        sorted_nodes: sorted_nodes,
        edge_endpoints: edge_endpoints,
        current_idx: current_idx,
        current_id: current_id,
        total_nodes: total_nodes,
        total_edges: total_edges,
        max_edges: max_edges,
        max_bytes: max_bytes
      )
    end

    # Deterministic multi-hub round-robin and bridge backbone, shared with
    # cnx_core::graph_budget::prune_display_graph.
    def global_priority_order(adj, rank_degrees, current_idx, ranked, cap)
      n_count = ranked.length
      k_seeds = [[cap / 4, 1].max, 8, ranked.length].min
      seeds = ranked.first(k_seeds)

      is_selected = Array.new(n_count, false)
      is_backbone = Array.new(n_count, false)
      priority_order = []

      seeds.each do |seed|
        next if priority_order.length >= cap || is_selected[seed]

        is_selected[seed] = true
        is_backbone[seed] = true
        priority_order << seed
      end

      (0...seeds.length).each do |i|
        ((i + 1)...seeds.length).each do |j|
          path = shortest_path_idx(adj, seeds[i], seeds[j], 4)
          next unless path

          newly_needed = path.count { |idx| !is_selected[idx] }
          next unless priority_order.length + newly_needed <= cap

          path.each do |idx|
            is_backbone[idx] = true
            unless is_selected[idx]
              is_selected[idx] = true
              priority_order << idx
            end
          end
        end
      end

      queues = seeds.map do |seed|
        adj[seed].sort_by { |nbr| [-rank_degrees[nbr], nbr] }
      end

      progressed = true
      while priority_order.length < cap && progressed
        progressed = false
        queues.each do |queue|
          while (cand = queue.shift)
            next if is_selected[cand]

            is_selected[cand] = true
            priority_order << cand
            progressed = true
            break
          end
          break if priority_order.length >= cap
        end
      end

      ranked.each do |idx|
        break if priority_order.length >= cap
        next if is_selected[idx]

        is_selected[idx] = true
        priority_order << idx
      end

      priority_order.each_with_index.sort_by do |idx, pos|
        tier = if current_idx == idx
          0
        elsif is_backbone[idx]
          1
        else
          2
        end
        [tier, pos]
      end.map(&:first)
    end

    def fit_priority_order(priority_order:, sorted_nodes:, edge_endpoints:, current_idx:, current_id:, total_nodes:, total_edges:, max_edges:, max_bytes:)
      n_count = sorted_nodes.length
      build_k = lambda do |keep_count|
        keep_mask = Array.new(n_count, false)
        priority_order.first(keep_count).each { |idx| keep_mask[idx] = true }

        kept_nodes = []
        n_count.times { |i| kept_nodes << sorted_nodes[i] if keep_mask[i] }

        kept_edges = select_edges(edge_endpoints, keep_mask, max_edges)

        is_partial = kept_nodes.length < total_nodes || kept_edges.length < total_edges
        format_payload(
          status: is_partial ? "partial" : "complete",
          current_id: current_idx && keep_mask[current_idx] ? sorted_nodes[current_idx].fetch("id") : nil,
          total_nodes: total_nodes,
          total_edges: total_edges,
          nodes: kept_nodes,
          edges: kept_edges
        )
      end

      full_cap = build_k.call(priority_order.length)
      return full_cap if JSON.generate(full_cap).bytesize <= max_bytes

      lo = 1
      hi = priority_order.length - 1
      best = nil
      while lo <= hi
        mid = lo + ((hi - lo) / 2)
        cand = build_k.call(mid)
        if JSON.generate(cand).bytesize <= max_bytes
          best = cand
          lo = mid + 1
        elsif mid == 1
          break
        else
          hi = mid - 1
        end
      end

      best || stats_only_payload(current_id, total_nodes, total_edges)
    end

    # Use the existing weight order to build a maximum spanning forest, then
    # fill spare slots with the strongest remaining edges in the same order.
    def select_edges(edge_endpoints, keep_mask, max_edges)
      return [] if max_edges <= 0
      if edge_endpoints.size <= max_edges
        return edge_endpoints.filter_map { |u, v, edge| edge if keep_mask[u] && keep_mask[v] }
      end

      parents = Array.new(keep_mask.size) { |i| i }
      forest = []
      extra = []
      edge_endpoints.each_with_index do |(u, v, _), index|
        next unless keep_mask[u] && keep_mask[v]

        left = component_root(parents, u)
        right = component_root(parents, v)
        if left == right
          extra << index if extra.size < max_edges
        else
          parents[left] = right
          forest << index
          break if forest.size == max_edges
        end
      end
      forest.concat(extra.first(max_edges - forest.size)).sort!.map { |i| edge_endpoints[i].last }
    end

    def component_root(parents, i)
      while parents[i] != i
        parents[i] = parents[parents[i]]
        i = parents[i]
      end
      i
    end

    def stats_only_payload(current_id, total_nodes, total_edges)
      format_payload(
        status: "stats_only",
        current_id: current_id,
        total_nodes: total_nodes,
        total_edges: total_edges,
        nodes: [],
        edges: []
      )
    end

    def format_payload(status:, current_id:, total_nodes:, total_edges:, nodes:, edges:)
      payload = { "status" => status }
      payload["current_id"] = current_id if current_id
      payload["total_nodes"] = total_nodes
      payload["total_edges"] = total_edges
      payload["nodes"] = nodes
      payload["edges"] = edges
      payload
    end

    def shortest_path_idx(adj, start_idx, goal_idx, max_hops)
      return [start_idx] if start_idx == goal_idx

      parent = Array.new(adj.length)
      visited = Array.new(adj.length, false)
      visited[start_idx] = true
      queue = [[start_idx, 0]]

      until queue.empty?
        curr, dist = queue.shift
        next if dist >= max_hops

        adj[curr].each do |nbr|
          next if visited[nbr]

          visited[nbr] = true
          parent[nbr] = curr
          if nbr == goal_idx
            path = [goal_idx]
            cur = goal_idx
            while (p = parent[cur])
              path << p
              break if p == start_idx

              cur = p
            end
            return path.reverse
          end
          queue << [nbr, dist + 1]
        end
      end
      nil
    end

    def sort_edges(edges)
      edges.map do |edge|
        edge.key?("count") ? edge : edge.merge("count" => 1)
      end.sort_by do |edge|
        [-edge.fetch("count"), edge.fetch("source"), edge.fetch("target"), edge.fetch("kind")]
      end
    end
  end
end

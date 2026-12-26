(function () {
  "use strict";

  const PRESET_REGIONS = [
    "德国", "法国", "英国", "美国", "巴西", "日本", "韩国",
    "澳大利亚", "沙特阿拉伯", "卡塔尔", "阿联酋", "印度尼西亚", "马来西亚", "新加坡"
  ];
  const ROLES = ["全部工单", "产品与研发", "品牌与市场推广", "销售与支付渠道", "服务与合规运营"];
  const TRIAGE_COLUMNS = [
    { key: "保持全球统一", sub: "零改造成本 · 保住原产核心优势" },
    { key: "全球统一改进", sub: "单次主干升级 · 全球市场同步受益" },
    { key: "配置化适配", sub: "低成本国家开关 · 勿独立重写代码" },
    { key: "当地独立设计", sub: "专项预算立项 · 重构本土交易/仪式" },
    { key: "暂缓并验证", sub: "小流量/单店实测 · 验证ROI后再放量" },
  ];

  const state = {
    isLocalApi: false,
    consultantMode: false,
    partnerName: "联合出海咨询团队",
    carriers: [],
    playbooks: [],
    allProbes: [],
    activePlaybookId: null,
    gateMode: "sandbox",
    carrier: "hardware_product",
    regions: ["德国", "法国", "澳大利亚"],
    brief: "",
    availableProbes: [],
    checkedProbes: new Set(),
    diagnosis: null,
    orderDecisions: {}, // order_id -> { status, signer, reason }
    activeSubview: "orders",
    activeRoleFilter: "全部工单",
    masterStats: null,
  };

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function firstUrl(raw) {
    if (!raw) return "";
    const parts = String(raw).split(/\s*\|\s*/);
    return parts[0] ? parts[0].trim() : "";
  }

  // -------------------------------------------------------------------------
  // Data Adapter Layer (Local SQLite API vs Static GitHub Pages Bundle)
  // -------------------------------------------------------------------------
  const Adapter = {
    async init() {
      try {
        const res = await fetch("/api/playbooks", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          const stRes = await fetch("/api/stats", { cache: "no-store" });
          const st = stRes.ok ? await stRes.json() : null;
          state.isLocalApi = true;
          state.carriers = data.carriers || [];
          state.playbooks = data.playbooks || [];
          state.allProbes = data.all_probes || [];
          state.masterStats = st;
          return;
        }
      } catch (_) {
        // Fallback to static bundle
      }
      const bundle = window.GLOBAL_L10N_DEMO_DATA || {};
      state.isLocalApi = false;
      state.carriers = bundle.carriers || [];
      state.playbooks = bundle.playbooks || [];
      state.allProbes = bundle.probes || [];
      state.masterStats = (bundle.meta && bundle.meta.master_db_stats) || null;
    },

    async getProbes(carrier, gateMode, regions, brief) {
      if (state.isLocalApi) {
        const qs = new URLSearchParams({
          carrier,
          gate_mode: gateMode,
          regions: regions.join(","),
          brief: brief || "",
        });
        const res = await fetch("/api/probes?" + qs.toString(), { cache: "no-store" });
        if (res.ok) return await res.json();
      }
      // Client-side fallback probe matching
      const bLow = (brief || "").toLowerCase();
      const detected = [];
      const matched = [];
      for (const p of state.allProbes) {
        let score = 0;
        if ((p.carriers || []).includes(carrier)) score += 4;
        if ((p.gates || []).includes(gateMode)) score += 2;
        for (const r of regions) {
          if ((p.regions || []).some((pr) => pr.includes(r) || r.includes(pr))) score += 3;
        }
        const hits = (p.keywords || []).filter((kw) => bLow.includes(kw.toLowerCase()));
        if (hits.length) {
          score += 10;
          hits.forEach((h) => { if (!detected.includes(h)) detected.push(h); });
        }
        if (score >= 4) {
          matched.push({ id: p.id, label: p.label, auto_checked: hits.length > 0, kp_ids: p.kp_ids, _s: score });
        }
      }
      matched.sort((a, b) => Number(b.auto_checked) - Number(a.auto_checked) || b._s - a._s);
      return { probes: matched.slice(0, 8), detected_keywords: detected };
    },

    async runDiagnosis(payload) {
      if (state.isLocalApi) {
        const res = await fetch("/api/diagnose", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (res.ok) return await res.json();
      }
      return runStaticDiagnosis(payload);
    },

    async searchExplorer(q, vertical, polarity, designTag) {
      if (state.isLocalApi) {
        const qs = new URLSearchParams({
          q: q || "",
          vertical: vertical || "",
          polarity: polarity || "",
          design_tag: designTag || "",
          limit: "40",
        });
        const res = await fetch("/api/search?" + qs.toString(), { cache: "no-store" });
        if (res.ok) return await res.json();
      }
      const bundle = window.GLOBAL_L10N_DEMO_DATA || {};
      let items = bundle.items || [];
      const ql = (q || "").trim().toLowerCase();
      if (ql) {
        items = items.filter((it) =>
          (it.summary || "").toLowerCase().includes(ql) ||
          (it.regions || []).join(" ").toLowerCase().includes(ql) ||
          (it.cases || []).some((c) =>
            (c.case_title || "").toLowerCase().includes(ql) ||
            (c.brand_or_entity || "").toLowerCase().includes(ql) ||
            (c.what_happened || "").toLowerCase().includes(ql)
          )
        );
      }
      if (vertical) items = items.filter((it) => (it.biz_scenes || []).includes(vertical));
      if (designTag) items = items.filter((it) => (it.tags || []).includes(designTag) || (it.types || []).includes(designTag));
      if (polarity) items = items.filter((it) => (it.cases || []).some((c) => c.polarity === polarity));
      return { total: items.length, items };
    },

    async getKpDetail(kpId) {
      if (state.isLocalApi) {
        const res = await fetch("/api/kp/" + encodeURIComponent(kpId), { cache: "no-store" });
        if (res.ok) return await res.json();
      }
      const bundle = window.GLOBAL_L10N_DEMO_DATA || {};
      return (bundle.items || []).find((x) => x.kp_id === kpId) || null;
    },
  };

  function runStaticDiagnosis(payload) {
    const bundle = window.GLOBAL_L10N_DEMO_DATA || {};
    const precomputed = bundle.precomputed_diagnoses || {};
    if (payload.playbook_id && precomputed[payload.playbook_id] && !payload.override_custom) {
      return JSON.parse(JSON.stringify(precomputed[payload.playbook_id]));
    }
    // Dynamic client-side synthesis from bundled items + master matrix index
    const items = bundle.items || [];
    const carrierObj = state.carriers.find((c) => c.id === payload.carrier) || state.carriers[0] || { label: "", verticals: [] };
    const regions = payload.regions && payload.regions.length ? payload.regions : ["全球"];
    const checkedIds = new Set(payload.checked_probes || []);
    const priorityKpIds = new Set();
    for (const p of state.allProbes) {
      if (checkedIds.has(p.id)) (p.kp_ids || []).forEach((id) => priorityKpIds.add(id));
    }
    const bLow = (payload.brief || "").toLowerCase();
    const scored = items.map((it) => {
      let s = 0;
      if (priorityKpIds.has(it.kp_id)) s += 30;
      for (const r of regions) {
        if ((it.regions || []).some((ir) => ir.includes(r) || r.includes(ir))) s += 8;
      }
      for (const v of carrierObj.verticals || []) {
        if ((it.biz_scenes || []).includes(v)) s += 5;
      }
      if (bLow && bLow.length >= 2) {
        for (const w of ["转盘", "cookie", "pix", "分期", "斋月", "清真", "抽卡", "断肢", "专利", "退货", "维修", "植物奶", "小费", "过敏原", "逗号", "信息密度"]) {
          if (bLow.includes(w) && (it.summary || "").toLowerCase().includes(w)) s += 10;
        }
      }
      return { it, s };
    }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);

    const chosen = (scored.length ? scored : items.slice(0, 6).map((it) => ({ it, s: 1 }))).slice(0, 9);
    const matrixIdx = bundle.region_vertical_counts || {};
    let masterMatchedKps = 0;
    let masterMatchedCases = 0;
    for (const r of regions) {
      const rEntry = matrixIdx[r] || {};
      masterMatchedKps += rEntry.kps || 45;
      masterMatchedCases += rEntry.cases || 420;
    }

    const workOrders = chosen.map((entry, i) => {
      const kp = entry.it;
      const rl = (kp.rules && kp.rules[0]) || {
        rule_id: "rule_demo_" + i,
        rule_layer: "L3-文化符号与合规红线",
        triage_default: "配置化适配",
        severity: "Critical",
        check_trigger: "目标市场产品、营销或渠道方案上线前",
        test_step: "对照目标国法规与本土消费习惯完成合规与漏斗核验。",
        acceptance_criteria: "消除阻断级违规风险并通过本土关键链路验收。",
      };
      const cases = kp.cases || [];
      const hasLegal = cases.some((c) => c.case_category === "负向-法律判例");
      let track = rl.severity === "Critical" && hasLegal ? "致命红线" : "漏斗黑洞";
      if (rl.rule_layer === "L3-定位与仪式重构" && !hasLegal) track = "逆向红利";
      return {
        order_id: "WO-" + String(i + 1).padStart(2, "0"),
        kp_id: kp.kp_id,
        rule_id: rl.rule_id,
        diagnostic_track: track,
        severity: rl.severity || "High",
        triage: rl.triage_default || "配置化适配",
        cost_saver_badge: (rl.triage_default === "配置化适配" || rl.triage_default === "全球统一改进") ? "低成本国家开关 · 勿独立重写" : "本土专项闭环",
        role: rl.rule_layer === "L2-支付契约与售后" ? "销售与支付渠道" : (rl.rule_layer === "L3-定位与仪式重构" ? "品牌与市场推广" : "产品与研发"),
        rule_layer: rl.rule_layer,
        regions: kp.regions || regions,
        biz_scenes: kp.biz_scenes || [],
        mechanisms: kp.mechanisms || [],
        kp_summary: kp.summary,
        primary_url: kp.primary_url,
        check_trigger: rl.check_trigger,
        test_step: rl.test_step,
        acceptance_criteria: rl.acceptance_criteria,
        execution_routing: "内部配置整改 + 本地持牌通道/合规复核",
        meeting_line: "周会定调：参照同赛道一手正反判例，按【" + (rl.triage_default || "配置化适配") + "】派单验收后放行。",
        default_status: track === "逆向红利" ? "排期采纳" : "待裁决",
        cases: cases,
      };
    });

    const redCount = workOrders.filter((w) => w.diagnostic_track === "致命红线").length;
    const fricCount = workOrders.filter((w) => w.diagnostic_track === "漏斗黑洞").length;
    const arbCount = workOrders.filter((w) => w.diagnostic_track === "逆向红利").length;
    const saverCount = workOrders.filter((w) => ["保持全球统一", "配置化适配", "全球统一改进"].includes(w.triage)).length;

    return {
      context: {
        playbook_id: null,
        gate_mode: payload.gate_mode || "sandbox",
        gate_mode_label: payload.gate_mode === "preflight" ? "出街放行门禁" : "立项准入沙盘",
        carrier: payload.carrier,
        carrier_label: carrierObj.label,
        regions,
        brief: payload.brief || "",
        checked_probes: Array.from(checkedIds),
        detected_tokens: [],
      },
      scope_telemetry: {
        master_matched_kps: masterMatchedKps,
        master_matched_cases: masterMatchedCases,
        active_work_orders: workOrders.length,
        is_public_slice: true,
      },
      verdict: {
        code: redCount > 0 ? "BLOCK" : (fricCount > 0 ? "CONDITIONAL_GO" : "GO"),
        label: redCount > 0 ? "BLOCK · 阻断放行" : (fricCount > 0 ? "CONDITIONAL GO · 附条件放行" : "GO · 准予放行"),
        reason: `公开体验切片当前展示 ${workOrders.length} 项高优诊断工单（本地全量主库在该市场与赛道组合下共收录约 ${masterMatchedKps} 个冲突知识点与 ${masterMatchedCases} 条真实商业案例）。`,
        trap_tag: redCount > 0 ? "合规暴雷预警：存在未解除的法定阻断红线" : "护栏与增长预检",
      },
      ledger: {
        redline_card: {
          count: redCount,
          headline: `命中 ${redCount} 项合规阻断红线`,
          benchmarks: workOrders.flatMap((w) => w.cases).filter((c) => c.case_category === "负向-法律判例").slice(0, 3).map((c) => c.case_title),
        },
        friction_saver_card: {
          friction_count: fricCount,
          cost_saver_count: saverCount,
          headline: `堵住 ${fricCount} 处漏斗黑洞 · 省下 ${saverCount} 项伪定制重做`,
          detail: "利用国家参数开关与全球统一底座替代高成本重复开发。",
        },
        arbitrage_card: {
          count: arbCount,
          headline: `激活 ${arbCount} 项逆向溢价与增长杠杆`,
          benchmarks: workOrders.flatMap((w) => w.cases).filter((c) => c.polarity === "positive").slice(0, 3).map((c) => c.case_title),
        },
      },
      market_matrix: regions.map((r) => ({
        region: r,
        redlines: Math.max(1, Math.round(redCount / regions.length)),
        frictions: Math.max(1, Math.round(fricCount / regions.length)),
        local_rebuilds: 1,
        arbitrage_ops: Math.max(1, arbCount),
        recommended_pace: redCount > 0 ? "完成合规开关整改后准入" : "可优先试水验证",
      })),
      work_orders: workOrders,
    };
  }

  // -------------------------------------------------------------------------
  // UI Rendering Functions
  // -------------------------------------------------------------------------
  function renderHeaderBadge() {
    const el = document.getElementById("runtimeBadge");
    if (state.isLocalApi && state.masterStats) {
      el.textContent = `本地全库实时引擎 · ${(state.masterStats.total_kps || 0).toLocaleString()} 引子 / ${(state.masterStats.total_cases || 0).toLocaleString()} 案例`;
    } else if (state.masterStats) {
      el.textContent = `公开体验样板 (<0.5%切片) · 主库 ${(state.masterStats.total_knowledge_points || 12630).toLocaleString()} 引子 / ${(state.masterStats.total_cases_in_local_db || 139036).toLocaleString()} 案例`;
    } else {
      el.textContent = "跨文化体检引擎已就绪";
    }
  }

  function renderPlaybookStrip() {
    const wrap = document.getElementById("playbookStrip");
    wrap.innerHTML = state.playbooks.map((pb) => {
      const active = pb.id === state.activePlaybookId ? "active" : "";
      return `
        <div class="pb-card ${active}" data-pb="${esc(pb.id)}">
          <div class="pb-badge">${esc(pb.badge)}</div>
          <div class="pb-title">${esc(pb.title)}</div>
          <div class="pb-meta">${esc(pb.persona)}</div>
        </div>
      `;
    }).join("");

    wrap.querySelectorAll(".pb-card").forEach((card) => {
      card.addEventListener("click", () => loadPlaybook(card.getAttribute("data-pb")));
    });
  }

  function renderCommandControls() {
    // Gate mode buttons
    document.querySelectorAll("#gateSwitch .gate-opt").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-gate") === state.gateMode);
    });

    // Carrier select
    const cSel = document.getElementById("carrierSelect");
    cSel.innerHTML = state.carriers.map((c) =>
      `<option value="${esc(c.id)}" ${c.id === state.carrier ? "selected" : ""}>${esc(c.label)}</option>`
    ).join("");

    // Region chips
    const allRegs = Array.from(new Set([...PRESET_REGIONS, ...state.regions]));
    const rWrap = document.getElementById("regionChips");
    rWrap.innerHTML = allRegs.map((r) => {
      const active = state.regions.includes(r) ? "active" : "";
      return `<span class="reg-chip ${active}" data-reg="${esc(r)}">${esc(r)}</span>`;
    }).join("");
    rWrap.querySelectorAll(".reg-chip").forEach((chip) => {
      chip.addEventListener("click", async () => {
        const reg = chip.getAttribute("data-reg");
        state.activePlaybookId = null;
        if (state.regions.includes(reg)) {
          if (state.regions.length > 1) state.regions = state.regions.filter((x) => x !== reg);
        } else {
          state.regions = [...state.regions, reg];
        }
        renderPlaybookStrip();
        renderCommandControls();
        await refreshProbes(false);
      });
    });

    document.getElementById("briefInput").value = state.brief;
  }

  async function refreshProbes(preserveChecked) {
    const res = await Adapter.getProbes(state.carrier, state.gateMode, state.regions, state.brief);
    state.availableProbes = res.probes || [];
    if (!preserveChecked) {
      res.probes.forEach((p) => {
        if (p.auto_checked) state.checkedProbes.add(p.id);
      });
    }
    const tokWrap = document.getElementById("tokenHits");
    const kws = res.detected_keywords || [];
    tokWrap.innerHTML = kws.length
      ? `<span>已从简报自动捕获风险触发词：</span>` + kws.map((k) => `<span class="tok-pill">${esc(k)}</span>`).join("")
      : `<span>提示：输入如“转盘 / 仅信用卡 / 斋月 / 自取柜 / 抽卡 / 以修代换 / 小数点”将自动匹配探针</span>`;

    renderProbeList();
  }

  function renderProbeList() {
    const pWrap = document.getElementById("probeList");
    if (!state.availableProbes.length) {
      pWrap.innerHTML = `<div style="color:var(--muted);font-size:12px;padding:10px;">当前市场与载体组合下可直接点击运行全量规则扫描</div>`;
    } else {
      pWrap.innerHTML = state.availableProbes.map((p) => {
        const checked = state.checkedProbes.has(p.id);
        return `
          <label class="probe-item ${checked ? "checked" : ""}">
            <input type="checkbox" data-pid="${esc(p.id)}" ${checked ? "checked" : ""} />
            <span>${esc(p.label)}</span>
          </label>
        `;
      }).join("");
      pWrap.querySelectorAll("input[type=checkbox]").forEach((cb) => {
        cb.addEventListener("change", () => {
          const pid = cb.getAttribute("data-pid");
          state.activePlaybookId = null;
          if (cb.checked) state.checkedProbes.add(pid);
          else state.checkedProbes.delete(pid);
          renderPlaybookStrip();
          renderProbeList();
        });
      });
    }
    document.getElementById("probeCountText").textContent = `已勾选 ${state.checkedProbes.size} 项母国打法探针`;
  }

  async function loadPlaybook(pbId) {
    const pb = state.playbooks.find((x) => x.id === pbId);
    if (!pb) return;
    state.activePlaybookId = pb.id;
    state.gateMode = pb.gate_mode;
    state.carrier = pb.carrier;
    state.regions = [...pb.regions];
    state.brief = pb.brief;
    state.checkedProbes = new Set(pb.checked_probes || []);

    document.getElementById("walkthroughNote").innerHTML =
      `<b>当前演示实例（${esc(pb.persona)}）：</b>${esc(pb.value_summary)}`;

    renderPlaybookStrip();
    renderCommandControls();
    await refreshProbes(true);
    await executeDiagnosis(false);
  }

  async function executeDiagnosis(overrideCustom) {
    const payload = {
      playbook_id: overrideCustom ? null : state.activePlaybookId,
      override_custom: Boolean(overrideCustom),
      gate_mode: state.gateMode,
      carrier: state.carrier,
      regions: state.regions,
      brief: state.brief,
      checked_probes: Array.from(state.checkedProbes),
    };
    const diag = await Adapter.runDiagnosis(payload);
    state.diagnosis = diag;
    state.orderDecisions = {};
    (diag.work_orders || []).forEach((w) => {
      state.orderDecisions[w.order_id] = {
        status: w.default_status || "待裁决",
        signer: "",
        reason: "",
      };
    });
    renderDiagnosisAll();
  }

  function recomputeLiveVerdict() {
    const diag = state.diagnosis;
    if (!diag) return;
    const orders = diag.work_orders || [];
    let unresolvedRed = 0;
    let waivedRed = 0;
    let unresolvedFric = 0;

    for (const w of orders) {
      const dec = state.orderDecisions[w.order_id] || { status: w.default_status };
      if (w.diagnostic_track === "致命红线") {
        if (dec.status === "验收通过") {
          // resolved
        } else if (dec.status === "知情豁免上线" && dec.signer.trim()) {
          waivedRed += 1;
        } else {
          unresolvedRed += 1;
        }
      } else if (w.diagnostic_track === "漏斗黑洞" && dec.status !== "验收通过") {
        unresolvedFric += 1;
      }
    }

    const banner = document.getElementById("verdictBanner");
    const badge = document.getElementById("verdictBadge");
    const reason = document.getElementById("verdictReason");
    const trap = document.getElementById("trapPill");

    banner.classList.remove("BLOCK", "CONDITIONAL_GO", "GO");
    if (unresolvedRed > 0) {
      banner.classList.add("BLOCK");
      badge.textContent = "BLOCK · 阻断放行";
      reason.textContent = `仍有 ${unresolvedRed} 项法定合规或封禁硬红线处于未解除状态（共检出 ${orders.length} 项跨文化工单），整改验收通过或完成高管实名知情豁免前严禁带病出街。`;
    } else if (waivedRed > 0 || unresolvedFric > 0) {
      banner.classList.add("CONDITIONAL_GO");
      badge.textContent = "CONDITIONAL GO · 附条件放行";
      reason.textContent = waivedRed > 0
        ? `硬性阻断项已转入附条件放行（含 ${waivedRed} 项业务负责人实名知情豁免留痕，已同步写入导出报告归档；另有 ${unresolvedFric} 项漏斗黑洞待优化）。`
        : `所有致命合规红线均已解除，剩余 ${unresolvedFric} 项转化漏斗折损项建议按五类分流限期配置修复。`;
    } else {
      banner.classList.add("GO");
      badge.textContent = "GO · 准予放行";
      reason.textContent = "全部合规红线与关键漏斗折损项均已验收闭环，准予按计划推进目标市场上线。";
    }
    trap.textContent = (diag.verdict && diag.verdict.trap_tag) || "";
  }

  function renderDiagnosisAll() {
    const diag = state.diagnosis;
    if (!diag) return;

    // Telemetry hint
    const st = diag.scope_telemetry || {};
    document.getElementById("scopeTelemetryHint").textContent =
      `主库在该市场与赛道下共关联 ${(st.master_matched_kps || 0).toLocaleString()} 个冲突点与 ${(st.master_matched_cases || 0).toLocaleString()} 条实证案例 · 当前聚焦 Top ${st.active_work_orders || 0} 项核心处方`;

    recomputeLiveVerdict();

    // 3 P&L Ledgers
    const lg = diag.ledger || {};
    const rc = lg.redline_card || {};
    document.getElementById("ledgerRedHead").textContent = rc.headline || "-";
    document.getElementById("ledgerRedList").innerHTML = (rc.benchmarks || []).map((b) => `<li>${esc(b)}</li>`).join("");

    const fc = lg.friction_saver_card || {};
    document.getElementById("ledgerAmberHead").textContent = fc.headline || "-";
    document.getElementById("ledgerAmberDesc").textContent = fc.detail || "-";

    const ac = lg.arbitrage_card || {};
    document.getElementById("ledgerGreenHead").textContent = ac.headline || "-";
    document.getElementById("ledgerGreenList").innerHTML = (ac.benchmarks || []).map((b) => `<li>${esc(b)}</li>`).join("");

    // Multi-market matrix
    const mm = diag.market_matrix || [];
    document.getElementById("marketMatrixBody").innerHTML = mm.map((m) => `
      <tr>
        <td><b>${esc(m.region)}</b></td>
        <td><span style="color:${m.redlines > 0 ? "var(--red)" : "var(--muted)"};font-weight:700;">${m.redlines} 项</span></td>
        <td>${m.frictions} 项</td>
        <td>${m.local_rebuilds} 项</td>
        <td><span style="color:var(--green);font-weight:700;">${m.arbitrage_ops} 项</span></td>
        <td>${esc(m.recommended_pace)}</td>
      </tr>
    `).join("");

    renderRoleFilterPills();
    renderWorkOrdersTable();
    renderTriageBoard();
  }

  function renderRoleFilterPills() {
    const orders = (state.diagnosis && state.diagnosis.work_orders) || [];
    const wrap = document.getElementById("rolePills");
    wrap.innerHTML = ROLES.map((r) => {
      const cnt = r === "全部工单" ? orders.length : orders.filter((w) => w.role === r).length;
      const active = state.activeRoleFilter === r ? "active" : "";
      return `<button type="button" class="role-pill ${active}" data-role="${esc(r)}">${esc(r)} (${cnt})</button>`;
    }).join("");
    wrap.querySelectorAll(".role-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeRoleFilter = btn.getAttribute("data-role");
        renderRoleFilterPills();
        renderWorkOrdersTable();
      });
    });
  }

  function renderWorkOrdersTable() {
    const orders = (state.diagnosis && state.diagnosis.work_orders) || [];
    const filtered = state.activeRoleFilter === "全部工单"
      ? orders
      : orders.filter((w) => w.role === state.activeRoleFilter);

    const tbody = document.getElementById("workOrdersBody");
    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:24px;">该职能角色下暂无待办工单</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map((w) => {
      const dec = state.orderDecisions[w.order_id] || { status: w.default_status || "待裁决", signer: "", reason: "" };
      const isWaiver = dec.status === "知情豁免上线";
      return `
        <tr>
          <td>
            <span class="track-badge track-${esc(w.diagnostic_track)}">${esc(w.diagnostic_track)}</span>
            <div style="font-family:var(--mono);font-size:11px;color:var(--muted);margin-top:4px;">${esc(w.order_id)} · ${esc((w.regions || []).slice(0, 3).join("/"))}</div>
          </td>
          <td>
            <div style="font-weight:700;margin-bottom:4px;">${esc(w.role)}</div>
            <span class="triage-tag">${esc(w.triage)}</span>
            ${w.cost_saver_badge ? `<span class="saver-note">${esc(w.cost_saver_badge)}</span>` : ""}
          </td>
          <td>
            <div style="font-weight:650;color:var(--ink);margin-bottom:4px;">${esc(w.kp_summary)}</div>
            <div style="font-size:12px;color:var(--ink-secondary);"><b>排查动作：</b>${esc(w.test_step)}</div>
          </td>
          <td>
            <div style="font-size:12.2px;color:var(--ink-secondary);">${esc(w.acceptance_criteria)}</div>
          </td>
          <td class="consultant-only">
            <div style="font-size:12px;color:#1e3a8a;font-weight:600;">${esc(w.execution_routing)}</div>
          </td>
          <td>
            <select class="status-sel" data-oid="${esc(w.order_id)}">
              ${["待裁决", "排期整改", "14天灰度验证", "验收通过", "知情豁免上线", "排期采纳"].map((st) =>
                `<option value="${esc(st)}" ${dec.status === st ? "selected" : ""}>${esc(st)}</option>`
              ).join("")}
            </select>
            ${isWaiver ? `
              <div class="waiver-box">
                <input type="text" class="waiver-signer" data-oid="${esc(w.order_id)}" value="${esc(dec.signer)}" placeholder="必填：豁免拍板人姓名" />
                <input type="text" class="waiver-reason" data-oid="${esc(w.order_id)}" value="${esc(dec.reason)}" placeholder="豁免理由（写入归档简报）" />
              </div>
            ` : ""}
          </td>
          <td>
            <button type="button" class="btn-outline open-cases-btn" data-oid="${esc(w.order_id)}">正反实证 (${(w.cases || []).length})</button>
          </td>
        </tr>
      `;
    }).join("");

    tbody.querySelectorAll(".status-sel").forEach((sel) => {
      sel.addEventListener("change", () => {
        const oid = sel.getAttribute("data-oid");
        state.orderDecisions[oid].status = sel.value;
        renderWorkOrdersTable();
        recomputeLiveVerdict();
      });
    });
    tbody.querySelectorAll(".waiver-signer").forEach((inp) => {
      inp.addEventListener("input", () => {
        const oid = inp.getAttribute("data-oid");
        state.orderDecisions[oid].signer = inp.value;
        recomputeLiveVerdict();
      });
    });
    tbody.querySelectorAll(".waiver-reason").forEach((inp) => {
      inp.addEventListener("input", () => {
        const oid = inp.getAttribute("data-oid");
        state.orderDecisions[oid].reason = inp.value;
      });
    });
    tbody.querySelectorAll(".open-cases-btn").forEach((btn) => {
      btn.addEventListener("click", () => openCaseDrawer(btn.getAttribute("data-oid")));
    });
  }

  function renderTriageBoard() {
    const orders = (state.diagnosis && state.diagnosis.work_orders) || [];
    const board = document.getElementById("triageBoard");
    board.innerHTML = TRIAGE_COLUMNS.map((col) => {
      const list = orders.filter((w) => w.triage === col.key);
      return `
        <div class="triage-col">
          <div class="triage-col-head">
            <div class="triage-col-title">
              <span>${esc(col.key)}</span>
              <span style="font-family:var(--mono);color:var(--accent);">${list.length}</span>
            </div>
            <div class="triage-col-sub">${esc(col.sub)}</div>
          </div>
          <div class="triage-cards">
            ${list.length ? list.map((w) => `
              <div class="t-card">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <span class="track-badge track-${esc(w.diagnostic_track)}">${esc(w.diagnostic_track)}</span>
                  <span style="font-size:11px;color:var(--muted);">${esc(w.role)}</span>
                </div>
                <div class="t-card-title">${esc(w.kp_summary.slice(0, 68))}${w.kp_summary.length > 68 ? "..." : ""}</div>
                <div style="font-size:11.5px;color:var(--muted);margin-bottom:6px;">验收：${esc(w.acceptance_criteria.slice(0, 56))}...</div>
                <button type="button" class="btn-outline open-cases-btn-board" data-oid="${esc(w.order_id)}" style="width:100%;padding:4px 8px;font-size:11.5px;">核验正反案例 (${(w.cases || []).length})</button>
              </div>
            `).join("") : `<div style="color:var(--muted);font-size:11.8px;padding:12px;text-align:center;">当前场景无此分流项</div>`}
          </div>
        </div>
      `;
    }).join("");

    board.querySelectorAll(".open-cases-btn-board").forEach((btn) => {
      btn.addEventListener("click", () => openCaseDrawer(btn.getAttribute("data-oid")));
    });
  }

  // -------------------------------------------------------------------------
  // Step 4: 2x2 Four-Quadrant Real Case Proof Drawer
  // -------------------------------------------------------------------------
  function openCaseDrawer(orderId) {
    const orders = (state.diagnosis && state.diagnosis.work_orders) || [];
    const w = orders.find((x) => x.order_id === orderId);
    if (!w) return;

    document.getElementById("drawerMeta").textContent = `${w.order_id} · ${w.rule_layer} · 五类分流：${w.triage} · 责任角色：${w.role}`;
    document.getElementById("drawerTitle").textContent = `${(w.regions || []).join(" / ")} · 跨文化碰撞四象限实证核验`;

    const cases = w.cases || [];
    const q1 = cases.filter((c) => c.case_category === "正向-产品成功");
    const q2 = cases.filter((c) => c.case_category === "正向-营销成功");
    const q3 = cases.filter((c) => c.case_category === "负向-法律判例");
    const q4 = cases.filter((c) => c.case_category === "负向-公关灾难" || c.case_category === "负向-商业受挫");

    function renderCaseCell(title, cls, arr) {
      return `
        <div class="q-cell ${cls}">
          <div class="q-cell-head">${esc(title)} (${arr.length})</div>
          ${arr.length ? arr.map((c) => {
            const url = firstUrl(c.source_url);
            return `
              <div class="c-item">
                <div class="c-brand">${esc(c.brand_or_entity || "涉事商业主体")} (${esc(c.event_year || "-")}) · ${esc(c.case_title)}</div>
                <div class="c-line"><b>事件经过：</b>${esc(c.what_happened)}</div>
                ${c.business_impact ? `<div class="c-line"><b>商业后果：</b>${esc(c.business_impact)}</div>` : ""}
                ${c.localization_lesson ? `<div class="c-line"><b>策略启示：</b>${esc(c.localization_lesson)}</div>` : ""}
                ${url ? `<div style="margin-top:5px;font-size:11.5px;"><a href="${esc(url)}" target="_blank" rel="noopener">核验一手权威信源 (${esc(c.source_domain || "原链")}) ↗</a></div>` : ""}
              </div>
            `;
          }).join("") : `<div style="font-size:11.8px;color:var(--muted);padding:8px 0;">该象限暂无代表性案例</div>`}
        </div>
      `;
    }

    const kpUrl = firstUrl(w.primary_url);
    document.getElementById("drawerBody").innerHTML = `
      <div style="background:var(--surface-alt);border:1px solid var(--border);border-radius:6px;padding:11px 13px;font-size:13px;">
        <b>底层碰撞机制（${esc((w.mechanisms || []).join(" / "))}）：</b>${esc(w.kp_summary)}
        ${kpUrl ? `<div style="margin-top:5px;font-size:12px;"><a href="${esc(kpUrl)}" target="_blank" rel="noopener">查看知识点原始基准出处 ↗</a></div>` : ""}
      </div>
      <div class="meeting-callout"><b>${esc(w.meeting_line)}</b></div>
      <div class="quad-2x2">
        ${renderCaseCell("第一象限 · 正向-产品成功（产品/机制破局抄作业）", "pos", q1)}
        ${renderCaseCell("第二象限 · 正向-营销成功（品牌/叙事溢价抄作业）", "pos", q2)}
        ${renderCaseCell("第三象限 · 负向-法律判例（监管罚单与诉讼威慑）", "neg", q3)}
        ${renderCaseCell("第四象限 · 负向-公关灾难与商业受挫（市场抵制前车之鉴）", "neg", q4)}
      </div>
    `;

    document.getElementById("drawerBackdrop").classList.add("open");
    document.getElementById("caseDrawer").classList.add("open");
  }

  function closeDrawer() {
    document.getElementById("drawerBackdrop").classList.remove("open");
    document.getElementById("caseDrawer").classList.remove("open");
  }

  // -------------------------------------------------------------------------
  // Export Executive Markdown Brief & Role Work-Order CSV
  // -------------------------------------------------------------------------
  function downloadBlob(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 100);
  }

  function exportMarkdownBrief() {
    const diag = state.diagnosis;
    if (!diag) return;
    const ctx = diag.context || {};
    const badgeText = document.getElementById("verdictBadge").textContent;
    const reasonText = document.getElementById("verdictReason").textContent;
    const titlePrefix = state.consultantMode
      ? `CreateWithHao × ${state.partnerName} · 跨文化业务扩张体检与分流裁决简报`
      : `跨文化业务扩张体检与分流裁决简报`;

    const lines = [
      `# ${titlePrefix}`,
      ``,
      `- 业务卡点：${ctx.gate_mode_label || "-"}`,
      `- 扩张载体：${ctx.carrier_label || "-"}`,
      `- 目标市场：${(ctx.regions || []).join("、")}`,
      `- 当前放行裁决：**${badgeText}**（${reasonText}）`,
      ``,
      `# 商业损益三笔账`,
      ``,
      `1. **合规熔断敞口**：${diag.ledger.redline_card.headline}（参考判例：${(diag.ledger.redline_card.benchmarks || []).join("；")}）`,
      `2. **漏斗止损与省钱减法**：${diag.ledger.friction_saver_card.headline}`,
      `3. **逆向溢价与增长杠杆**：${diag.ledger.arbitrage_card.headline}（参考标杆：${(diag.ledger.arbitrage_card.benchmarks || []).join("；")}）`,
      ``,
      `# 分角色策略处方与裁决留痕`,
      ``,
      `| 工单编号 | 诊断轨 | 责任角色 | 五类成本分流 | 碰撞要点 | 验收标准 | 裁决状态 / 豁免拍板人 |`,
      `| :--- | :--- | :--- | :--- | :--- | :--- | :--- |`,
    ];

    for (const w of diag.work_orders || []) {
      const dec = state.orderDecisions[w.order_id] || { status: w.default_status };
      const stLabel = dec.status === "知情豁免上线"
        ? `知情豁免上线（拍板人：${dec.signer || "未填"}｜理由：${dec.reason || "无"}）`
        : dec.status;
      lines.push(
        `| ${w.order_id} | ${w.diagnostic_track} | ${w.role} | ${w.triage} | ${w.kp_summary.replace(/\|/g, "/").slice(0, 65)}... | ${w.acceptance_criteria.replace(/\|/g, "/")} | ${stLabel} |`
      );
    }
    downloadBlob(`跨文化业务体检简报_${(ctx.regions || []).join("_")}.md`, lines.join("\n"), "text/markdown;charset=utf-8");
  }

  function exportOrdersCsv() {
    const diag = state.diagnosis;
    if (!diag) return;
    const headers = [
      "工单编号", "诊断轨", "严重度", "责任角色", "五类成本分流", "目标市场",
      "碰撞诊断摘要", "排查步骤", "二元验收标准", "执行路径归属", "当前裁决状态", "知情豁免拍板人", "豁免理由", "代表性案例与一手信源"
    ];
    const rows = [headers];
    for (const w of diag.work_orders || []) {
      const dec = state.orderDecisions[w.order_id] || { status: w.default_status, signer: "", reason: "" };
      const caseSample = (w.cases || []).slice(0, 2).map((c) => `${c.brand_or_entity}(${c.event_year}):${c.case_title} [${firstUrl(c.source_url)}]`).join(" | ");
      rows.push([
        w.order_id, w.diagnostic_track, w.severity, w.role, w.triage, (w.regions || []).join("/"),
        w.kp_summary, w.test_step, w.acceptance_criteria, w.execution_routing,
        dec.status, dec.signer || "", dec.reason || "", caseSample
      ]);
    }
    const csv = "\uFEFF" + rows.map((r) => r.map((cell) => `"${String(cell == null ? "" : cell).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    downloadBlob(`四角色跨文化验收工单_${((diag.context && diag.context.regions) || []).join("_")}.csv`, csv, "text/csv;charset=utf-8");
  }

  // -------------------------------------------------------------------------
  // Secondary Mode: Raw Knowledge Graph Explorer
  // -------------------------------------------------------------------------
  async function initExplorer() {
    const vSel = document.getElementById("expVertical");
    const verticals = [
      "电商与零售", "SaaS与AI产品", "金融与支付", "品牌与公关",
      "实体产品与硬件", "智能座舱与机器人", "海外建厂与供应链", "游戏与文娱IP",
      "餐饮与文旅", "职场与跨国管理", "教育与医疗大健康", "日常跨文化通识"
    ];
    vSel.innerHTML = `<option value="">全部 12 大商业场景</option>` + verticals.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("");

    const dSel = document.getElementById("expDesignTag");
    const designTags = (state.masterStats && state.masterStats.design_tags && state.masterStats.design_tags.length)
      ? state.masterStats.design_tags
      : [
          "产品设计", "视觉设计", "音乐与声音设计", "工业设计", "汽车设计", "包装设计",
          "空间设计", "建筑与景观设计", "时尚设计", "影视叙事", "游戏设计", "服务设计",
          "食品配方设计", "香水与香氛配方", "美妆与个护配方", "家居与生活用品设计",
          "品牌命名与文案创意", "AI创意设计"
        ].map((name) => ({ name, count: null }));
    dSel.innerHTML = `<option value="">全部 18 大创作与设计标签</option>` + designTags.map((t) =>
      `<option value="${esc(t.name)}">${esc(t.name)}${t.count != null ? ` (${t.count})` : ""}</option>`
    ).join("");
    dSel.addEventListener("change", runExplorerSearch);
    vSel.addEventListener("change", runExplorerSearch);
    document.getElementById("expPolarity").addEventListener("change", runExplorerSearch);
    await runExplorerSearch();
  }

  async function runExplorerSearch() {
    const q = document.getElementById("expQuery").value;
    const v = document.getElementById("expVertical").value;
    const p = document.getElementById("expPolarity").value;
    const d = document.getElementById("expDesignTag").value;
    const res = await Adapter.searchExplorer(q, v, p, d);
    const items = res.items || [];
    document.getElementById("expCountText").textContent = `命中 ${(res.total || items.length).toLocaleString()} 条（当前展示前 ${items.length} 条）`;
    const listEl = document.getElementById("expList");
    if (!items.length) {
      listEl.innerHTML = `<div style="padding:24px;text-align:center;color:var(--muted);">无匹配知识点</div>`;
      return;
    }
    const designTagSet = new Set([
      "产品设计", "视觉设计", "音乐与声音设计", "工业设计", "汽车设计", "包装设计",
      "空间设计", "建筑与景观设计", "时尚设计", "影视叙事", "游戏设计", "服务设计",
      "食品配方设计", "香水与香氛配方", "美妆与个护配方", "家居与生活用品设计",
      "品牌命名与文案创意", "AI创意设计"
    ]);
    listEl.innerHTML = items.map((it, idx) => {
      const dTags = Array.from(new Set([...(it.tags || []), ...(it.types || [])])).filter((x) => designTagSet.has(x));
      const tagHtml = dTags.length
        ? `<div style="margin-top:5px;display:flex;flex-wrap:wrap;gap:4px;">` + dTags.map((t) =>
            `<span style="font-size:10.5px;padding:1px 6px;border-radius:4px;background:#eef2ff;color:#1d4ed8;border:1px solid #c7d2fe;">${esc(t)}</span>`
          ).join("") + `</div>`
        : "";
      return `
      <div class="kp-row ${idx === 0 ? "active" : ""}" data-kpid="${esc(it.kp_id)}">
        <div style="font-size:11.5px;color:var(--muted);margin-bottom:4px;">
          <b>${esc((it.regions || []).join(" / "))}</b> · ${esc((it.biz_scenes || []).join(" · "))}
        </div>
        <div style="font-size:13px;color:var(--ink);">${esc(it.summary)}</div>
        ${tagHtml}
      </div>
    `;
    }).join("");
    listEl.querySelectorAll(".kp-row").forEach((row) => {
      row.addEventListener("click", () => {
        listEl.querySelectorAll(".kp-row").forEach((r) => r.classList.remove("active"));
        row.classList.add("active");
        loadExplorerDetail(row.getAttribute("data-kpid"));
      });
    });
    if (items[0]) loadExplorerDetail(items[0].kp_id);
  }

  async function loadExplorerDetail(kpId) {
    const detail = await Adapter.getKpDetail(kpId);
    if (!detail) return;
    document.getElementById("expDetailId").textContent = detail.kp_id;
    const rules = detail.rules || [];
    const cases = (detail.cases || []).filter((c) => !c.is_primary_seed);
    document.getElementById("expDetail").innerHTML = `
      <div style="background:var(--surface-alt);border:1px solid var(--border);border-radius:6px;padding:12px;margin-bottom:12px;">
        <b>知识点引子：</b>${esc(detail.summary)}
      </div>
      <div style="font-weight:700;margin-bottom:8px;">关联可执行本地化规则 (${rules.length})</div>
      ${rules.map((r) => `
        <div style="background:var(--amber-bg);border:1px solid var(--amber-border);border-radius:6px;padding:10px 12px;margin-bottom:8px;font-size:12.4px;">
          <div><b>[${esc(r.rule_layer)}] 分流：${esc(r.triage_default)} · ${esc(r.severity)}</b></div>
          <div style="margin-top:4px;">排查：${esc(r.test_step)}</div>
          <div style="margin-top:3px;">验收：${esc(r.acceptance_criteria)}</div>
        </div>
      `).join("")}
      <div style="font-weight:700;margin:14px 0 8px;">四象限真实商业案例 (${cases.length})</div>
      ${cases.map((c) => {
        const u = firstUrl(c.source_url);
        const borderCol = c.polarity === "positive" ? "var(--green)" : "var(--red)";
        return `
          <div style="border:1px solid var(--border);border-left:4px solid ${borderCol};border-radius:6px;padding:10px 12px;margin-bottom:8px;font-size:12.4px;">
            <div style="font-weight:700;">[${esc(c.case_category)}] ${esc(c.brand_or_entity)} (${esc(c.event_year)}) · ${esc(c.case_title)}</div>
            <div style="margin-top:4px;color:var(--ink-secondary);">${esc(c.what_happened)}</div>
            ${u ? `<div style="margin-top:4px;font-size:11.5px;"><a href="${esc(u)}" target="_blank" rel="noopener">核验一手信源 ↗</a></div>` : ""}
          </div>
        `;
      }).join("")}
    `;
  }

  // -------------------------------------------------------------------------
  // Event Bindings & Bootstrap
  // -------------------------------------------------------------------------
  function bindEvents() {
    // Mode tabs
    document.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const m = btn.getAttribute("data-mode");
        document.querySelectorAll(".mode-btn").forEach((b) => b.classList.toggle("active", b === btn));
        document.getElementById("pane-diagnosis").classList.toggle("active", m === "diagnosis");
        document.getElementById("pane-explorer").classList.toggle("active", m === "explorer");
      });
    });

    // Enterprise vs Consultant view
    const entBtn = document.getElementById("viewEnterpriseBtn");
    const conBtn = document.getElementById("viewConsultantBtn");
    entBtn.addEventListener("click", () => {
      state.consultantMode = false;
      entBtn.classList.add("active");
      conBtn.classList.remove("active");
      document.body.classList.remove("consultant-mode");
    });
    conBtn.addEventListener("click", () => {
      state.consultantMode = true;
      conBtn.classList.add("active");
      entBtn.classList.remove("active");
      document.body.classList.add("consultant-mode");
    });
    document.getElementById("partnerNameInput").addEventListener("input", (e) => {
      state.partnerName = e.target.value || "联合出海咨询团队";
      document.getElementById("cobrandTitle").textContent =
        `CreateWithHao 全球扩张引擎 × ${state.partnerName} · 售前靶向体检简报`;
    });

    // Gate mode switch
    document.querySelectorAll("#gateSwitch .gate-opt").forEach((btn) => {
      btn.addEventListener("click", async () => {
        state.gateMode = btn.getAttribute("data-gate");
        state.activePlaybookId = null;
        renderPlaybookStrip();
        renderCommandControls();
        await refreshProbes(false);
      });
    });

    // Carrier select
    document.getElementById("carrierSelect").addEventListener("change", async (e) => {
      state.carrier = e.target.value;
      state.activePlaybookId = null;
      renderPlaybookStrip();
      await refreshProbes(false);
    });

    // Brief input live keyword detection
    let briefTimer = null;
    document.getElementById("briefInput").addEventListener("input", (e) => {
      state.brief = e.target.value;
      state.activePlaybookId = null;
      clearTimeout(briefTimer);
      briefTimer = setTimeout(() => {
        renderPlaybookStrip();
        refreshProbes(false);
      }, 220);
    });

    // Clear & Run buttons
    document.getElementById("clearCustomBtn").addEventListener("click", async () => {
      state.activePlaybookId = null;
      state.brief = "";
      state.checkedProbes = new Set();
      document.getElementById("walkthroughNote").innerHTML =
        `<b>自定义业务体检模式：</b>请选择业务卡点、载体与目标市场，粘贴贵司方案简报或直接勾选右侧反问探针后点击「运行跨文化业务体检」。`;
      renderPlaybookStrip();
      renderCommandControls();
      await refreshProbes(true);
    });

    document.getElementById("runDiagBtn").addEventListener("click", () => executeDiagnosis(true));

    // Subview tabs (Orders table vs 5-way Triage board)
    document.querySelectorAll(".subtab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sv = btn.getAttribute("data-subview");
        state.activeSubview = sv;
        document.querySelectorAll(".subtab-btn").forEach((b) => b.classList.toggle("active", b === btn));
        document.getElementById("subview-orders").style.display = sv === "orders" ? "block" : "none";
        document.getElementById("subview-triage").style.display = sv === "triage" ? "block" : "none";
      });
    });

    // Exports & Drawer
    document.getElementById("exportMdBtn").addEventListener("click", exportMarkdownBrief);
    document.getElementById("exportCsvBtn").addEventListener("click", exportOrdersCsv);
    document.getElementById("closeDrawerBtn").addEventListener("click", closeDrawer);
    document.getElementById("drawerBackdrop").addEventListener("click", closeDrawer);

    // Explorer search
    document.getElementById("expSearchBtn").addEventListener("click", runExplorerSearch);
    document.getElementById("expResetBtn").addEventListener("click", () => {
      document.getElementById("expQuery").value = "";
      document.getElementById("expDesignTag").value = "";
      document.getElementById("expVertical").value = "";
      document.getElementById("expPolarity").value = "";
      runExplorerSearch();
    });
  }

  async function boot() {
    await Adapter.init();
    renderHeaderBadge();
    bindEvents();
    renderPlaybookStrip();
    if (state.playbooks.length > 0) {
      await loadPlaybook(state.playbooks[0].id);
    } else {
      renderCommandControls();
      await refreshProbes(false);
      await executeDiagnosis(true);
    }
    await initExplorer();
  }

  boot();
})();

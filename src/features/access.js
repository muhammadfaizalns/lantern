/* Access Inspector UI: explain a user's access, list who has access, compare two users,
 * and decode a pasted access error.
 */
(() => {
  "use strict";
  const NS = globalThis.Lantern;
  const { h, clear, button, badge, callout } = NS.ui;
  const OPS = [
    ["read", "Read"],
    ["write", "Edit"],
    ["create", "Create"],
    ["unlink", "Delete"],
  ];

  async function render(el, app, params = {}) {
    const insp = NS.access.createInspector(app.client);
    const state = {
      tab: params.tab || "explain",
      userId: params.userId || null,
      userLabel: null,
      model: params.model || app.model() || "res.partner",
      recordId: params.recordId !== undefined ? params.recordId : app.ctx.viewType === "form" ? app.ctx.resId : null,
      operation: params.operation || "read",
      companies: "default",
      compareB: null,
    };
    const tabs = h("div", { style: { marginBottom: "12px" } });
    const content = h("div");
    el.append(tabs, content);
    if (!app.client.isAdmin) el.prepend(callout("warn", "Reading access rules needs the Administration / Settings rights. Without them parts of the explanation may be missing."));

    function drawTabs() {
      clear(tabs);
      tabs.append(
        NS.ui.segmented(
          [
            ["explain", "Explain"],
            ["who", "Who has access"],
            ["compare", "Compare users"],
            ["error", "Paste an error"],
          ],
          state.tab,
          (v) => ((state.tab = v), drawTabs(), draw()),
        ),
      );
    }

    function userPicker(value, onChange, placeholder = "User…") {
      return NS.ui.combo({
        items: [],
        value,
        placeholder,
        onChange,
        loader: async (q) => {
          const rows = await app.client.searchRead("res.users", ["|", ["name", "ilike", q], ["login", "ilike", q]], ["name", "login", "share", "active"], { limit: 15, order: "share, name", context: { active_test: false } });
          return rows.map((r) => ({ value: r.id, label: r.name, hint: `${r.login}${r.share ? " · portal" : ""}${r.active ? "" : " · archived"}` }));
        },
      });
    }

    function draw() {
      clear(content);
      ({ explain: drawExplain, who: drawWho, compare: drawCompare, error: drawError })[state.tab]();
    }

    /* ---------------- explain ---------------- */
    function drawExplain(autoRun = false) {
      const out = h("div");
      const recPicker = NS.ui.recordPicker(app, state.model, state.recordId, (id) => (state.recordId = id), { placeholder: "Any record (optional)" });
      if (state.recordId) {
        app.client
          .read(state.model, [state.recordId], ["display_name"])
          .then(([r]) => r && recPicker.querySelector("input") && (recPicker.querySelector("input").value = r.display_name))
          .catch(() => {});
      }
      const up = userPicker(state.userId, (id) => (state.userId = id));
      if (state.userId) app.client.read("res.users", [state.userId], ["name"], { context: { active_test: false } }).then(([u]) => u && (up.querySelector("input").value = u.name)).catch(() => {});
      content.append(
        h(
          "div",
          { class: "stack" },
          NS.ui.field("User", up),
          h("div", { class: "grid2" }, NS.ui.field("Model", NS.ui.modelPicker(app, state.model, (m) => ((state.model = m), (state.recordId = null), draw()))), NS.ui.field("Record", h("div", { class: "row nowrap" }, h("div", { class: "grow" }, recPicker), state.recordId ? button("", { small: true, variant: "ghost", icon: "close", ariaLabel: "Any record", onClick: () => ((state.recordId = null), draw()) }) : null))),
          h(
            "div",
            { class: "row" },
            NS.ui.segmented(OPS, state.operation, (v) => ((state.operation = v), draw())),
            NS.ui.select(
              [
                ["default", "Their default company"],
                ["all", "All their companies"],
              ],
              state.companies,
              (v) => (state.companies = v),
              { style: { width: "auto" }, title: "Companies active in their session" },
            ),
            h("span", { class: "grow" }),
            button("Explain", { variant: "primary", icon: "access", onClick: () => run(out) }),
          ),
        ),
        out,
      );
      if (autoRun && state.userId) run(out);
    }

    async function run(out) {
      clear(out);
      if (!state.userId) return out.append(callout("warn", "Pick a user."));
      out.append(NS.ui.spinner("Checking access rights and rules, and menus…"));
      try {
        const v = await insp.explain({ userId: state.userId, model: state.model, operation: state.operation, recordId: state.recordId, companies: state.companies });
        let menus = [];
        try {
          menus = await insp.menus(state.model, v.user);
        } catch {
          /* menus are a bonus */
        }
        clear(out);
        drawVerdict(out, v, menus);
      } catch (e) {
        clear(out);
        out.append(callout("deny", e.message));
      }
    }

    function drawVerdict(out, v, menus) {
      const op = NS.access.OP_LABEL[v.operation];
      let recName = v.recordId ? `record #${v.recordId}` : `${v.model.name} records`;
      const verdict = v.recordChecked ? (v.allowed ? "ok" : "deny") : v.aclGranted ? "info" : "deny";
      const head =
        verdict === "ok"
          ? `${v.user.name} can ${op} this record.`
          : verdict === "deny"
            ? `${v.user.name} can't ${op} ${v.recordChecked ? "this record" : recName}.`
            : `${v.user.name} can ${op} some ${v.model.name} records${v.operation === "create" ? "" : ", depending on the record"}.`;
      out.append(h("div", { style: { margin: "14px 0 6px" } }, callout(verdict, h("strong", { style: { fontSize: "14px" } }, head))));
      for (const line of v.summary) out.append(callout(line.kind, line.text));

      // ACL table
      const aclRows = v.acl.lines.slice().sort((a, b) => Number(b.applies) - Number(a.applies));
      const mark = (b) => (b ? h("span", { class: "ok-text" }, "✓") : h("span", { class: "muted" }, "·"));
      out.append(
        NS.ui.details(
          `${v.v20 ? "Permissions" : "Access rights"} (${v.acl.lines.length})`,
          NS.ui.table(
            [
              { label: v.v20 ? "Permission" : "Access line", render: (r) => h("span", { style: { fontWeight: r.applies ? 600 : 400 } }, r.name) },
              { label: "Group", render: (r) => h("span", r.group, r.applies ? h("span", { class: "ok-text small" }, "  (member)") : null) },
              ...OPS.map(([k, l]) => ({ label: l[0], title: l, class: "num", render: (r) => mark(r.perms[k]) })),
            ],
            aclRows,
            { rowClass: (r) => (r.applies && r.perms[v.operation] ? "sel" : null), empty: v.v20 ? "No permission for this model." : "No access line for this model." },
          ),
          !v.aclGranted,
        ),
      );

      // Rules
      for (const rs of v.ruleSets) {
        const rows = rs.rules.slice().sort((a, b) => Number(b.applies) - Number(a.applies));
        const tbl = NS.ui.table(
          [
            { label: v.v20 ? "Access rule" : "Rule", render: (r) => h("div", h("div", { style: { fontWeight: 600 } }, r.name), h("div", { class: "muted small" }, r.global ? (v.v20 ? "Restriction: applies to everyone" : "Global: applies to everyone") : r.groups.map((g) => (g.member ? `✓ ${g.name}` : g.name)).join(", "))) },
            { label: "Applies", render: (r) => (r.applies ? badge(r.global ? (v.v20 ? "restriction" : "global") : v.v20 ? "permission" : "group", r.global ? "info" : "brand") : h("span", { class: "muted" }, "no")) },
            { label: "This record", render: (r) => (r.matches === true ? badge("matches", "ok") : r.matches === false ? badge("excludes", "bad") : h("span", { class: "muted" }, "unknown")) },
            {
              label: "Domain for this user",
              render: (r) =>
                r.error
                  ? h("span", { class: "bad-text small" }, r.error)
                  : r.domain
                    ? h("details", h("summary", { class: "mono small" }, NS.domain.print(r.domain, { multiline: false }).slice(0, 80)), h("pre", { class: "code" }, `Evaluated:\n${NS.domain.print(r.domain)}\n\nAs written:\n${r.source}`))
                    : h("span", { class: "mono small muted" }, r.source.slice(0, 60)),
            },
          ],
          rows,
          { rowClass: (r) => (r.matches === false ? "bad" : null), empty: v.v20 ? "No access rule for this operation." : "No record rule for this operation." },
        );
        const actions = rs.accessible !== null && v.operation !== "create" ? button(`Open the ${rs.accessible.toLocaleString()} records they can ${op}`, { small: true, icon: "external", onClick: () => app.open(rs.model, { domain: rs.combined, name: `${v.user.name}: ${op} ${rs.name}` }) }) : null;
        out.append(NS.ui.details(`${v.v20 ? "Access rules" : "Record rules"} on ${rs.name}${rs.field ? ` (via ${rs.field})` : ""} (${rs.rules.length})`, h("div", { class: "stack" }, tbl, actions), rs.ok === false));
      }

      // Menus
      if (menus.length) {
        out.append(
          NS.ui.details(
            `Menus (${menus.filter((m) => m.visible).length} of ${menus.length} visible to ${v.user.name})`,
            h(
              "div",
              { class: "stack", style: { gap: "4px" } },
              menus.map((m) =>
                h(
                  "div",
                  { class: "row nowrap" },
                  m.visible ? badge("visible", "ok") : badge("hidden", "bad"),
                  h("div", { class: "grow" }, h("div", m.menu), !m.visible ? h("div", { class: "muted small" }, m.actionBlocked ? "The action itself is restricted to other groups." : `Needs one of: ${m.blockedBy.map((b) => `${b.groups.join(" or ")} (menu "${b.name}")`).join("; ")}`) : null),
                ),
              ),
            ),
            menus.some((m) => !m.visible),
          ),
        );
      }
      out.append(
        h(
          "div",
          { class: "row", style: { marginTop: "10px" } },
          button("Open the user", { small: true, icon: "user", onClick: () => app.open("res.users", { ids: [v.user.id], form: true }) }),
          button("Compare with another user", { small: true, onClick: () => ((state.tab = "compare"), drawTabs(), draw()) }),
        ),
      );
    }

    /* ---------------- who ---------------- */
    function drawWho() {
      const out = h("div");
      content.append(
        h("div", { class: "stack" }, NS.ui.field("Model", NS.ui.modelPicker(app, state.model, (m) => ((state.model = m), draw()))), h("div", { class: "row" }, NS.ui.segmented(OPS, state.operation, (v) => ((state.operation = v), draw())), h("span", { class: "grow" }), button("List users", { variant: "primary", icon: "user", onClick: go }))),
        out,
      );
      async function go() {
        clear(out);
        out.append(NS.ui.spinner());
        try {
          const r = await insp.whoCan(state.model, state.operation);
          clear(out);
          out.append(
            h("p", { style: { marginTop: "12px" } }, r.everyone ? "An access line without a group grants this to every user." : h("span", "Granted through: ", Object.values(r.groups).join(", ") || "no group")),
            callout("info", `${r.total.toLocaleString()} user${r.total === 1 ? "" : "s"} have the access right. Rules with a domain can still restrict which records each of them reaches: use Explain for one user.`),
            NS.ui.table(
              [
                { label: "User", key: "name" },
                { label: "Login", key: "login" },
                { label: "", render: (u) => (u.share ? badge("portal", "neutral") : badge("internal", "info")) },
                { label: "", render: (u) => button("Explain", { small: true, onClick: () => ((state.userId = u.id), (state.tab = "explain"), drawTabs(), clear(content), drawExplain(true)) }) },
              ],
              r.users,
            ),
          );
        } catch (e) {
          clear(out);
          out.append(callout("deny", e.message));
        }
      }
    }

    /* ---------------- compare ---------------- */
    function drawCompare() {
      const out = h("div");
      content.append(
        h(
          "div",
          { class: "stack" },
          h("div", { class: "grid2" }, NS.ui.field("User A (can)", userPicker(state.userId, (id) => (state.userId = id))), NS.ui.field("User B (can't)", userPicker(state.compareB, (id) => (state.compareB = id)))),
          h("div", { class: "row" }, h("span", { class: "grow muted small" }, "See which groups one user has and the other doesn't."), button("Compare", { variant: "primary", onClick: go })),
        ),
        out,
      );
      async function go() {
        clear(out);
        if (!state.userId || !state.compareB) return out.append(callout("warn", "Pick two users."));
        out.append(NS.ui.spinner());
        try {
          const r = await insp.compareUsers(state.userId, state.compareB);
          clear(out);
          const list = (items) => (items.length ? h("div", { class: "stack", style: { gap: "3px" } }, items.map((g) => h("div", g.name))) : h("div", { class: "muted" }, "None"));
          out.append(
            h("p", { style: { marginTop: "12px" } }, `They share ${r.shared} group${r.shared === 1 ? "" : "s"}.`),
            h("div", { class: "grid2" }, NS.ui.card(`Only ${r.a.name} (${r.onlyA.length})`, list(r.onlyA)), NS.ui.card(`Only ${r.b.name} (${r.onlyB.length})`, list(r.onlyB))),
          );
        } catch (e) {
          clear(out);
          out.append(callout("deny", e.message));
        }
      }
    }

    /* ---------------- paste an error ---------------- */
    function drawError() {
      let text = "";
      const out = h("div");
      content.append(
        h(
          "div",
          { class: "stack" },
          h("p", { class: "muted" }, "Paste the access error a user got (\"Uh-oh! Looks like you have stumbled upon some top-secret records…\" or \"You are not allowed to…\"). Lantern finds the user, model, records and rules in it."),
          NS.ui.textarea("", (v) => (text = v), { rows: 8, placeholder: "Paste the error message here" }),
          h("div", { class: "row" }, h("span", { class: "grow" }), button("Explain this error", { variant: "primary", icon: "access", onClick: go })),
        ),
        out,
      );
      function go() {
        clear(out);
        const p = NS.access.parseError(text);
        if (!p.model) return out.append(callout("warn", "No model found in this text. It usually appears in parentheses, e.g. (sale.order: 12)."));
        state.model = p.model;
        state.recordId = p.ids[0] || null;
        state.operation = p.operation || "read";
        if (p.userId) state.userId = p.userId;
        out.append(
          callout(
            "info",
            h(
              "div",
              h("div", `Model: ${p.model}${p.ids.length ? `, records ${p.ids.join(", ")}` : ""}, operation: ${NS.access.OP_LABEL[state.operation]}${p.userName ? `, user: ${p.userName}` : ""}.`),
              p.rules.length ? h("div", `Odoo blamed: ${p.rules.join(", ")}.`) : null,
            ),
          ),
          button(p.userId ? "Explain it" : "Pick the user and explain", { variant: "primary", onClick: () => ((state.tab = "explain"), drawTabs(), clear(content), drawExplain(!!p.userId)) }),
        );
      }
    }

    drawTabs();
    draw();
  }

  (NS.features = NS.features || []).push({ id: "access", label: "Access Inspector", icon: "access", order: 30, render });
})();

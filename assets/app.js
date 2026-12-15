
(() => {
  "use strict";

  // ==========================================
  // CONFIGURATION
  // ==========================================

  const cfg = window.RENEWAL_DESK_CONFIG || {};

  const configReady =
    /^https:\/\/[a-zA-Z0-9-]+\.supabase\.co\/?$/.test(cfg.supabaseUrl || "") &&
    typeof cfg.supabaseKey === "string" &&
    cfg.supabaseKey.length > 20 &&
    !cfg.supabaseKey.includes("YOUR_");

  const $ = id => document.getElementById(id);

  let sb = null;
  let currentUser = null;
  let websites = [];
  let renewals = [];
  let activities = [];

  let currentFilter = "urgent";
  let toastTimer = null;
  let actionConfirmResolver = null;
  let actionConfirmMode = "closed";

  // ==========================================
  // BASIC FUNCTIONS
  // ==========================================

  function showOnly(id) {
    ["configView", "loginView", "deniedView", "appShell"].forEach(view => {
      $(view).hidden = view !== id;
    });
  }

  function toast(message, type = "success") {
    const el = $("toast");

    el.textContent = message;
    el.className = "toast show " + type;

    clearTimeout(toastTimer);

    toastTimer = setTimeout(() => {
      el.className = "toast";
    }, 3200);
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]);
  }

  function today() {
    const date = new Date();

    return new Date(
      date.getFullYear(),
      date.getMonth(),
      date.getDate()
    );
  }

  function parseDate(value) {
    if (!value) return null;

    const [year, month, day] = value.split("-").map(Number);

    return new Date(year, month - 1, day);
  }

  function dateString(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function daysLeft(value) {
    return Math.round(
      (parseDate(value) - today()) / 86400000
    );
  }

  function formatDate(value) {
    if (!value) return "—";

    return new Intl.DateTimeFormat("id-ID", {
      day: "2-digit",
      month: "short",
      year: "numeric"
    }).format(parseDate(value));
  }

  function formatDateTime(value) {
    return new Intl.DateTimeFormat("id-ID", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    }).format(new Date(value));
  }

  // ==========================================
  // FORMAT RUPIAH
  // ==========================================

  function rupiah(value) {
    const amount = Number(value || 0);

    return "Rp" + new Intl.NumberFormat("id-ID", {
      maximumFractionDigits: 0
    }).format(Number.isFinite(amount) ? amount : 0);
  }

  function parseMoney(value) {
    const digits = String(value ?? "").replace(/\D/g, "");

    return digits ? Number(digits) : 0;
  }

  function formatMoneyInput(value) {
    const amount = parseMoney(value);

    return amount
      ? new Intl.NumberFormat("id-ID", {
          maximumFractionDigits: 0
        }).format(amount)
      : "";
  }

  function initials(value) {
    const words = String(value || "Client")
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    return words
      .slice(0, 2)
      .map(word => word.charAt(0).toUpperCase())
      .join("") || "CL";
  }

  function setBusy(button, busy, label) {
    if (!button) return;

    button.disabled = busy;

    if (busy) {
      button.dataset.oldText = button.textContent;
      button.textContent = label || "Memproses...";
    } else if (button.dataset.oldText) {
      button.textContent = button.dataset.oldText;
      delete button.dataset.oldText;
    }
  }

  // ==========================================
  // LOGIN LOADING ANIMATION
  // ==========================================

  function setLoginLoading(
    loading,
    message = "Sedang memverifikasi akun..."
  ) {
    const button = $("loginBtn");
    const email = $("loginEmail");
    const password = $("loginPassword");

    let status = $("loginStatus");

    // Buat elemen status otomatis
    if (!status) {
      status = document.createElement("div");

      status.id = "loginStatus";
      status.className = "login-status";
      status.setAttribute("aria-live", "polite");

      button.insertAdjacentElement("afterend", status);
    }

    if (loading) {

      if (!button.dataset.originalHtml) {
        button.dataset.originalHtml = button.innerHTML;
      }

      button.disabled = true;
      email.disabled = true;
      password.disabled = true;

      status.hidden = false;
      status.textContent = message;
      status.className = "login-status loading";

      button.innerHTML = `
        <span class="login-loading-spinner"></span>
        <span>Memverifikasi akun...</span>
      `;

    } else {

      button.disabled = false;
      email.disabled = false;
      password.disabled = false;

      if (button.dataset.originalHtml) {
        button.innerHTML = button.dataset.originalHtml;
        delete button.dataset.originalHtml;
      }

      status.hidden = true;
      status.textContent = "";
      status.className = "login-status";
    }
  }

  // LOGIN SUCCESS
  function setLoginSuccess() {
    const button = $("loginBtn");
    const status = $("loginStatus");

    button.innerHTML = `
      <span class="login-success-check">✓</span>
      <span>Login berhasil!</span>
    `;

    status.hidden = false;

    status.textContent =
      "Login berhasil, menyiapkan dashboard...";

    status.className = "login-status success";
  }

  // ==========================================
  // WEBSITE STATUS
  // ==========================================

  function statusOf(site) {
    if (site.status === "suspended") return "suspended";
    if (site.status === "pending") return "pending";

    const remaining = daysLeft(site.expiry_date);

    if (remaining < 0) return "expired";
    if (remaining <= 7) return "soon";

    return "active";
  }

  const statusInfo = {
    active: ["Aktif", "green"],
    soon: ["Segera habis", "amber"],
    expired: ["Expired", "red"],
    suspended: ["Suspended", "red"],
    pending: ["Pending", "blue"]
  };

  function badge(status) {
    const [label, color] = statusInfo[status] ||
      ["Tidak diketahui", "gray"];

    return `<span class="badge ${color}">${label}</span>`;
  }

  function expiryLabel(remaining) {
    if (remaining < 0) {
      return `EXPIRED ${Math.abs(remaining)} DAYS AGO`;
    }

    if (remaining === 0) {
      return "EXPIRES TODAY";
    }

    return `${remaining} DAYS LEFT`;
  }

  // ==========================================
  // ACTIVITY LOG
  // ==========================================

  async function logActivity(websiteId, action, detail) {
    const { error } = await sb
      .from("activity_logs")
      .insert({
        website_id: websiteId || null,
        action,
        detail,
        user_id: currentUser.id
      });

    if (error) {
      console.warn("Log activity gagal:", error.message);
    }
  }

  // ==========================================
  // ADMIN AUTHORIZATION
  // ==========================================

  async function ensureAdmin(user) {
    const { data, error } = await sb
      .from("admins")
      .select("user_id")
      .eq("user_id", user.id)
      .maybeSingle();

    if (error) throw error;

    return !!data;
  }

  // ==========================================
  // SKELETON LOADING
  // ==========================================

  function skeletonRow() {
    return `<tr class="skeleton-row" aria-hidden="true">

      <td>
        <div class="skeleton-profile">
          <span class="skeleton-circle"></span>

          <div class="skeleton-copy">
            <i class="skeleton-line tall w-85"></i>
            <i class="skeleton-line w-55"></i>
          </div>
        </div>
      </td>

      <td>
        <div class="skeleton-stack">
          <i class="skeleton-line tall w-75"></i>
          <i class="skeleton-line w-45"></i>
          <i class="skeleton-line w-65"></i>
        </div>
      </td>

      <td>
        <div class="skeleton-stack">
          <i class="skeleton-line tall w-75"></i>
          <i class="skeleton-pill skeleton-shimmer"></i>
        </div>
      </td>

      <td>
        <div class="skeleton-stack">
          <i class="skeleton-line tall w-65"></i>
          <i class="skeleton-line w-45"></i>
        </div>
      </td>

      <td>
        <div class="skeleton-action">
          <i class="skeleton-line"></i>
          <i class="skeleton-line"></i>
          <i class="skeleton-line"></i>
        </div>
      </td>

    </tr>`;
  }

  function skeletonListRow() {
    return `<div class="skeleton-list-row" aria-hidden="true">

      <span class="skeleton-circle"></span>

      <div class="skeleton-copy">
        <i class="skeleton-line tall w-65"></i>
        <i class="skeleton-line w-45"></i>
      </div>

      <i class="skeleton-line end"></i>

    </div>`;
  }

  function showDashboardSkeleton() {
    document.querySelectorAll(
      ".stat .stat-icon, .stat strong"
    ).forEach(el => {
      el.classList.add("skeleton-shimmer");
    });

    $("websiteRows").innerHTML =
      Array.from({ length: 5 }, skeletonRow).join("");

    $("noticeList").innerHTML =
      Array.from({ length: 3 }, skeletonListRow).join("");

    $("renewalList").innerHTML =
      Array.from({ length: 3 }, skeletonListRow).join("");

    $("activityList").innerHTML =
      Array.from({ length: 3 }, skeletonListRow).join("");

    $("emptyState").hidden = true;

    $("recordCount").textContent = "Loading records...";
  }

  function hideDashboardSkeleton() {
    document.querySelectorAll(
      ".stat .stat-icon, .stat strong"
    ).forEach(el => {
      el.classList.remove("skeleton-shimmer");
    });
  }

  // ==========================================
  // LOAD DATA FROM SUPABASE
  // ==========================================

  async function loadData(showSkeleton = false) {
    if (showSkeleton) {
      showDashboardSkeleton();
    }

    try {

      const [
        websiteResult,
        renewalResult,
        activityResult
      ] = await Promise.all([

        sb.from("websites")
          .select("*")
          .order("expiry_date", { ascending: true }),

        sb.from("renewals")
          .select("*")
          .order("created_at", { ascending: false }),

        sb.from("activity_logs")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(8)

      ]);

      if (websiteResult.error) throw websiteResult.error;
      if (renewalResult.error) throw renewalResult.error;
      if (activityResult.error) throw activityResult.error;

      websites = websiteResult.data || [];
      renewals = renewalResult.data || [];
      activities = activityResult.data || [];

      render();

    } catch (error) {

      if (showSkeleton) {
        $("websiteRows").innerHTML = "";
        $("noticeList").innerHTML = "";
        $("renewalList").innerHTML = "";
        $("activityList").innerHTML = "";
      }

      throw error;

    } finally {

      if (showSkeleton) {
        hideDashboardSkeleton();
      }
    }
  }

  // ==========================================
  // FILTER
  // ==========================================

  function matchesMainFilter(site) {
    const status = statusOf(site);
    const remaining = daysLeft(site.expiry_date);

    if (currentFilter === "urgent") {
      return remaining >= 0 &&
        remaining <= 30 &&
        status !== "suspended" &&
        status !== "pending";
    }

    if (currentFilter === "active") {
      return status === "active" || status === "soon";
    }

    if (currentFilter === "expired") {
      return status === "expired";
    }

    return true;
  }

  function matchesStatusFilter(site, filter) {
    if (filter === "all") return true;

    const status = statusOf(site);

    if (filter === "active") {
      return status === "active" || status === "soon";
    }

    return status === filter;
  }

  // ==========================================
  // RENDER DASHBOARD
  // ==========================================

  function render() {
    const counts = {
      total: websites.length,
      active: 0,
      soon: 0,
      expired: 0,
      suspended: 0,
      pending: 0
    };

    websites.forEach(site => {
      counts[statusOf(site)] += 1;
    });

    const uniqueClients = new Set(
      websites
        .map(site =>
          String(site.customer || "")
            .trim()
            .toLocaleLowerCase("id-ID")
        )
        .filter(Boolean)
    );

    const now = new Date();

    const monthlyRevenue = renewals.reduce((sum, item) => {
      const created = new Date(item.created_at);

      return created.getFullYear() === now.getFullYear() &&
        created.getMonth() === now.getMonth()
        ? sum + Number(item.amount || 0)
        : sum;
    }, 0);

    const allTimeRevenue = renewals.reduce(
      (sum, item) => sum + Number(item.amount || 0),
      0
    );

    $("totalCount").textContent = uniqueClients.size;

    $("activeCount").textContent =
      counts.active + counts.soon;

    $("expiredCount").textContent =
      counts.expired;

    $("monthlyRevenue").textContent =
      rupiah(monthlyRevenue);

    $("totalRevenue").textContent =
      rupiah(allTimeRevenue);

    $("welcomeText").textContent =
      `Business performance & renewal tracking. Signed in as ${currentUser?.email || "admin"}.`;

    document.querySelectorAll(".filter-chip").forEach(button => {
      button.classList.toggle(
        "active",
        button.dataset.filter === currentFilter
      );
    });

    const query = $("searchInput").value
      .trim()
      .toLocaleLowerCase("id-ID");

    const statusFilter = $("statusFilter").value;

    let rows = websites.filter(site => {

      const searchable = [
        site.name,
        site.domain,
        site.customer,
        site.notes
      ].join(" ").toLocaleLowerCase("id-ID");

      return (!query || searchable.includes(query)) &&
        matchesMainFilter(site) &&
        matchesStatusFilter(site, statusFilter);
    });

    const sort = $("sortFilter").value;

    rows.sort((a, b) => {

      if (sort === "name") {
        return String(a.name).localeCompare(
          String(b.name),
          "id"
        );
      }

      if (sort === "newest") {
        return new Date(b.created_at) -
          new Date(a.created_at);
      }

      const difference =
        daysLeft(a.expiry_date) -
        daysLeft(b.expiry_date);

      return sort === "furthest"
        ? -difference
        : difference;
    });

    $("recordCount").textContent =
      `Showing ${rows.length} Records`;

    // WEBSITE TABLE

    $("websiteRows").innerHTML = rows.map(site => {

      const status = statusOf(site);
      const remaining = daysLeft(site.expiry_date);

      const statusAction =
        status === "suspended" ? "active" : "suspended";

      const statusLabel =
        status === "suspended" ? "Aktifkan" : "Suspend";

      const expiryClass =
        remaining < 0
          ? "expired"
          : remaining <= 7
            ? "urgent"
            : "normal";

      const name = escapeHtml(site.name);
      const domain = escapeHtml(site.domain);
      const customer = escapeHtml(site.customer);

      const statusClass =
        status === "suspended" ? "row-suspended" :
        status === "expired" ? "row-expired" :
        status === "soon" ? "row-urgent" : "";

      return `<tr class="record-row ${statusClass}">

        <td class="client-cell">

          <div class="client-profile">

            <span class="client-avatar">
              ${escapeHtml(initials(site.customer))}
            </span>

            <div class="client-copy">
              <b>${customer}</b>
              <small>${name}</small>
              <span class="client-caption">
                Website client
              </span>
            </div>

          </div>

        </td>

        <td class="service-cell">

          <b class="domain-name">${domain}</b>

          <div class="service-tags">
            <span class="service-tag">Website</span>
            <span class="service-tag soft">Domain</span>
          </div>

          <small class="service-name">${name}</small>

        </td>

        <td class="expiry-cell">

          <b>${formatDate(site.expiry_date)}</b>

          <span class="expiry-pill ${expiryClass}">
            ${expiryLabel(remaining)}
          </span>

          <div class="status-line">
            ${badge(status)}
          </div>

        </td>

        <td class="cost-cell">

          <b class="cost-value">${rupiah(site.price)}</b>
          <small>Biaya Perpanjangan</small>

        </td>

        <td class="actions-cell">

          <div class="actions">

            <button
              class="action-btn action-btn-renew"
              data-action="renew"
              data-id="${site.id}"
              title="Perpanjang masa aktif">

              <span class="action-btn-icon">↻</span>
              <span>Perpanjang</span>

            </button>

            <button
              class="action-btn action-btn-edit"
              data-action="edit"
              data-id="${site.id}"
              title="Edit data website">

              <span class="action-btn-icon">✎</span>
              <span>Edit</span>

            </button>

            <button
              class="action-btn ${
                status === "suspended"
                  ? "action-btn-activate"
                  : "action-btn-suspend"
              }"
              data-action="status"
              data-status="${statusAction}"
              data-id="${site.id}"
              title="${statusLabel}">

              <span class="action-btn-icon">
                ${status === "suspended" ? "▶" : "Ⅱ"}
              </span>

              <span>${statusLabel}</span>

            </button>

            <button
              class="action-btn action-btn-delete"
              data-action="delete"
              data-id="${site.id}"
              title="Hapus website">

              <span class="action-btn-icon">×</span>
              <span>Hapus</span>

            </button>

          </div>

        </td>

      </tr>`;
    }).join("");

    $("emptyState").hidden = rows.length !== 0;

    // WEBSITE SEGERA HABIS

    const urgentSites = websites
      .filter(site => statusOf(site) === "soon")
      .sort((a, b) =>
        daysLeft(a.expiry_date) -
        daysLeft(b.expiry_date)
      )
      .slice(0, 6);

    $("noticeList").innerHTML = urgentSites.length
      ? urgentSites.map(site => `
          <div class="notice-row">

            <span class="notice-dot"></span>

            <div>
              <b>${escapeHtml(site.name)}</b>
              <small>${escapeHtml(site.domain)}</small>
            </div>

            <strong>
              ${
                daysLeft(site.expiry_date) === 0
                  ? "Hari ini"
                  : daysLeft(site.expiry_date) + " hari lagi"
              }
            </strong>

          </div>
        `).join("")
      : `<div class="empty compact">
          <b>Tidak ada perpanjangan mendesak</b>
          <p>Website yang mendekati kedaluwarsa akan muncul di sini.</p>
        </div>`;

    // RENEWAL HISTORY

    const latestRenewals = renewals.slice(0, 8);

    $("renewalList").innerHTML = latestRenewals.length
      ? latestRenewals.map(item => `
          <div class="history-row">

            <span class="history-symbol">↻</span>

            <div>
              <b>${escapeHtml(item.website_name)}</b>

              <small>
                ${escapeHtml(item.domain)} ·
                ${formatDate(item.old_expiry_date)} →
                ${formatDate(item.new_expiry_date)}
              </small>
            </div>

            <strong class="history-amount">
              ${rupiah(item.amount)}
            </strong>

            <time>
              ${formatDateTime(item.created_at)}
            </time>

          </div>
        `).join("")
      : `<div class="empty compact">
          Belum ada riwayat perpanjangan.
        </div>`;

    // RECENT ACTIVITY

    $("activityList").innerHTML = activities.length
      ? activities.map(item => `
          <div class="activity-row">

            <div>
              <b>${escapeHtml(item.action)}</b>
              <small>${escapeHtml(item.detail)}</small>
            </div>

            <time>
              ${formatDateTime(item.created_at)}
            </time>

          </div>
        `).join("")
      : `<div class="empty compact">
          Belum ada aktivitas.
        </div>`;
  }

  // ==========================================
  // ADD / EDIT WEBSITE MODAL
  // ==========================================

  function openSiteModal(site = null) {

    $("siteModalTitle").textContent =
      site ? "Edit Website" : "Tambah Website";

    $("siteId").value = site?.id || "";
    $("siteName").value = site?.name || "";
    $("siteCustomer").value = site?.customer || "";
    $("siteDomain").value = site?.domain || "";

    $("siteStart").value =
      site?.start_date || dateString(today());

    $("siteExpiry").value = site?.expiry_date || dateString(
      new Date(
        today().getFullYear(),
        today().getMonth(),
        today().getDate() + 30
      )
    );

    $("sitePrice").value =
      formatMoneyInput(site?.price ?? 0);

    $("siteStatus").value =
      site?.status || "active";

    $("siteNotes").value =
      site?.notes || "";

    $("siteModal").classList.add("show");
  }

  // ==========================================
  // RENEW WEBSITE MODAL
  // ==========================================

  function openRenewModal(site) {

    $("renewId").value = site.id;

    $("renewInfo").innerHTML =
      `<b>${escapeHtml(site.name)}</b>
       <small>
         ${escapeHtml(site.domain)} ·
         Kedaluwarsa ${formatDate(site.expiry_date)}
       </small>`;

    $("renewPeriod").value = "30d";
    $("customDaysWrap").hidden = true;
    $("customDays").value = 30;

    $("renewAmount").value =
      formatMoneyInput(site.price || 0);

    $("renewNotes").value = "";

    $("renewModal").classList.add("show");
  }

  // ==========================================
  // LOADING TAMBAH / EDIT WEBSITE
  // ==========================================

  function showActionProgress(
    message = "Website sedang disimpan ke database Supabase. Mohon tunggu sebentar."
  ) {

    actionConfirmResolver = null;
    actionConfirmMode = "loading";

    const modal = $("actionConfirmModal");

    modal.classList.add("show");
    modal.setAttribute("aria-hidden", "false");

    document.body.classList.add("confirm-open");

    setActionConfirmLoading(message);
  }

  // ==========================================
  // SAVE WEBSITE
  // ==========================================

  async function saveSite(event) {

    event.preventDefault();

    const button = $("siteForm")
      .querySelector('button[type="submit"]');

    if (button.disabled) return;

    const id = $("siteId").value;

    const domain = $("siteDomain")
      .value.trim().toLowerCase();

    // VALIDASI DOMAIN

    if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))+$/.test(domain)) {

      toast(
        "Format domain tidak valid. Contoh: namadomain.com",
        "error"
      );

      $("siteDomain").focus();

      return;
    }

    const payload = {

      name: $("siteName").value.trim(),

      customer: $("siteCustomer").value.trim(),

      domain,

      start_date:
        $("siteStart").value || null,

      expiry_date:
        $("siteExpiry").value,

      price:
        parseMoney($("sitePrice").value),

      status:
        $("siteStatus").value,

      notes:
        $("siteNotes").value.trim() || null
    };

    const isEditing = Boolean(id);

    // LOADING BUTTON

    setBusy(
      button,
      true,
      isEditing
        ? "Menyimpan perubahan..."
        : "Menambahkan..."
    );

    // LOADING MODAL

    showActionProgress(
      isEditing
        ? `Perubahan data ${domain} sedang disimpan ke database Supabase.`
        : `Website ${domain} sedang ditambahkan ke database Supabase.`
    );

    try {

      let result;

      // EDIT

      if (isEditing) {

        result = await sb
          .from("websites")
          .update(payload)
          .eq("id", id)
          .select()
          .single();

      } else {

        // ADD

        result = await sb
          .from("websites")
          .insert({
            ...payload,
            created_by: currentUser.id
          })
          .select()
          .single();
      }

      if (result.error) throw result.error;

      // ACTIVITY LOG

      await logActivity(
        result.data.id,
        isEditing ? "edit" : "create",
        `Data website ${domain} ${
          isEditing ? "diperbarui" : "ditambahkan"
        }.`
      );

      $("siteModal").classList.remove("show");

      let refreshWarning = "";

      try {

        await loadData();

      } catch (refreshError) {

        console.error(refreshError);

        refreshWarning =
          " Data sudah tersimpan, tetapi dashboard perlu dimuat ulang.";
      }

      // SUCCESS

      setActionConfirmSuccess(
        isEditing
          ? "Website berhasil diperbarui!"
          : "Website berhasil ditambahkan!",

        `${domain} ${
          isEditing
            ? "sudah diperbarui"
            : "sudah masuk ke daftar website RenewalPro"
        }.${refreshWarning}`
      );

    } catch (error) {

      setActionConfirmError(
        error.message ||
        "Gagal menyimpan website. Periksa koneksi dan izin database."
      );

    } finally {

      setBusy(button, false);
    }
  }

  // ==========================================
  // RENEW WEBSITE
  // ==========================================

  async function renewSite(event) {

    event.preventDefault();

    const button = $("renewForm")
      .querySelector('button[type="submit"]');

    const period = $("renewPeriod").value;

    const custom =
      Number($("customDays").value) || 0;

    if (
      period === "custom" &&
      (custom < 1 || custom > 3650)
    ) {

      toast(
        "Jumlah hari harus 1 sampai 3650.",
        "error"
      );

      return;
    }

    setBusy(button, true, "Memproses...");

    try {

      const { data, error } = await sb.rpc(
        "renew_website",
        {
          p_website_id: $("renewId").value,

          p_period: period,

          p_custom_days:
            period === "custom" ? custom : null,

          p_amount:
            parseMoney($("renewAmount").value),

          p_notes:
            $("renewNotes").value.trim() || null
        }
      );

      if (error) throw error;

      $("renewModal").classList.remove("show");

      await loadData();

      toast(
        `Perpanjangan berhasil. Masa aktif baru sampai ${formatDate(data)}.`
      );

    } catch (error) {

      toast(
        error.message || "Gagal memperpanjang website.",
        "error"
      );

    } finally {

      setBusy(button, false);
    }
  }

  // ==========================================
  // CUSTOM CONFIRMATION MODAL
  // ==========================================

  function askActionConfirm(options = {}) {

    return new Promise(resolve => {

      if (actionConfirmResolver) {
        actionConfirmResolver(false);
      }

      actionConfirmResolver = resolve;
      actionConfirmMode = "confirm";

      const variant =
        options.variant === "success"
          ? "success"
          : "danger";

      const modal = $("actionConfirmModal");
      const dialog = $("actionConfirmDialog");
      const icon = $("actionConfirmIcon");
      const accept = $("actionConfirmAccept");

      $("actionConfirmEyebrow").textContent =
        options.eyebrow || "Konfirmasi tindakan";

      $("actionConfirmTitle").textContent =
        options.title || "Yakin ingin melanjutkan?";

      $("actionConfirmMessage").textContent =
        options.message ||
        "Periksa kembali tindakan yang akan dilakukan.";

      icon.textContent =
        options.icon ||
        (variant === "success" ? "✓" : "!");

      icon.className =
        "confirm-icon " + variant;

      dialog.className =
        "confirm-dialog " + variant;

      accept.textContent =
        options.confirmText || "Ya, lanjutkan";

      accept.className =
        "confirm-btn confirm-btn-primary " + variant;

      accept.disabled = false;

      $("actionConfirmCancel").hidden = false;
      $("actionConfirmClose").hidden = false;

      modal.classList.add("show");
      modal.setAttribute("aria-hidden", "false");

      document.body.classList.add("confirm-open");

      window.setTimeout(() => {
        $("actionConfirmCancel").focus();
      }, 40);
    });
  }

  // ==========================================
  // CLOSE CONFIRMATION
  // ==========================================

  function closeActionConfirm(confirmed = false) {

    const modal = $("actionConfirmModal");

    if (!modal) return;

    if (actionConfirmMode === "loading") {
      return;
    }

    modal.classList.remove("show");

    modal.setAttribute("aria-hidden", "true");

    document.body.classList.remove("confirm-open");

    const resolve = actionConfirmResolver;

    actionConfirmResolver = null;
    actionConfirmMode = "closed";

    if (resolve) {
      resolve(confirmed);
    }
  }

  // ==========================================
  // CONFIRM LOADING
  // ==========================================

  function setActionConfirmLoading(
    message = "Perubahan sedang disimpan ke database. Mohon tunggu sebentar."
  ) {

    actionConfirmMode = "loading";

    const dialog = $("actionConfirmDialog");
    const icon = $("actionConfirmIcon");
    const accept = $("actionConfirmAccept");

    dialog.className = "confirm-dialog loading";

    icon.className = "confirm-icon loading";

    icon.innerHTML =
      '<span class="confirm-spinner" aria-hidden="true"></span>';

    $("actionConfirmEyebrow").textContent =
      "Mohon tunggu";

    $("actionConfirmTitle").textContent =
      "Sedang memproses...";

    $("actionConfirmMessage").textContent =
      message;

    $("actionConfirmCancel").hidden = true;
    $("actionConfirmClose").hidden = true;

    accept.disabled = true;

    accept.className =
      "confirm-btn confirm-btn-primary loading";

    accept.innerHTML =
      '<span class="confirm-btn-spinner" aria-hidden="true"></span> Sedang memproses';
  }

  // ==========================================
  // CONFIRM SUCCESS
  // ==========================================

  function setActionConfirmSuccess(title, message) {

    actionConfirmMode = "success";

    const dialog = $("actionConfirmDialog");
    const icon = $("actionConfirmIcon");
    const accept = $("actionConfirmAccept");

    dialog.className = "confirm-dialog success";

    icon.textContent = "✓";

    icon.className =
      "confirm-icon success confirm-success-pop";

    $("actionConfirmEyebrow").textContent =
      "Berhasil disimpan";

    $("actionConfirmTitle").textContent =
      title || "Berhasil!";

    $("actionConfirmMessage").textContent =
      message || "Perubahan berhasil disimpan.";

    $("actionConfirmCancel").hidden = true;
    $("actionConfirmClose").hidden = true;

    accept.disabled = false;

    accept.className =
      "confirm-btn confirm-btn-primary success";

    accept.textContent = "Selesai";
  }

  // ==========================================
  // CONFIRM ERROR
  // ==========================================

  function setActionConfirmError(message) {

    actionConfirmMode = "error";

    const dialog = $("actionConfirmDialog");
    const icon = $("actionConfirmIcon");
    const accept = $("actionConfirmAccept");

    dialog.className = "confirm-dialog danger";

    icon.textContent = "×";

    icon.className =
      "confirm-icon danger confirm-success-pop";

    $("actionConfirmEyebrow").textContent =
      "Terjadi kesalahan";

    $("actionConfirmTitle").textContent =
      "Gagal memproses";

    $("actionConfirmMessage").textContent =
      message ||
      "Permintaan tidak berhasil diproses. Silakan coba lagi.";

    $("actionConfirmCancel").hidden = true;
    $("actionConfirmClose").hidden = false;

    accept.disabled = false;

    accept.className =
      "confirm-btn confirm-btn-primary danger";

    accept.textContent = "Tutup";
  }

  // ==========================================
  // SUSPEND / ACTIVATE WEBSITE
  // ==========================================

  async function changeStatus(site, status) {

    const isSuspending =
      status === "suspended";

    const confirmed = await askActionConfirm({

      variant: isSuspending ? "danger" : "success",

      eyebrow: isSuspending
        ? "Penangguhan website"
        : "Aktivasi website",

      title: isSuspending
        ? "Suspend website ini?"
        : "Aktifkan kembali?",

      message: isSuspending
        ? `Status ${site.domain} akan diubah menjadi Suspended di RenewalPro. Tindakan ini hanya mengubah status di dashboard, belum mematikan layanan pada server hosting.`
        : `Website ${site.domain} akan ditandai Aktif kembali di RenewalPro.`,

      confirmText: isSuspending
        ? "Ya, suspend"
        : "Ya, aktifkan",

      icon: isSuspending ? "Ⅱ" : "✓"
    });

    if (!confirmed) return;

    try {

      const { error } = await sb
        .from("websites")
        .update({ status })
        .eq("id", site.id);

      if (error) throw error;

      await logActivity(
        site.id,
        "status",
        `Status ${site.domain} diubah menjadi ${status}.`
      );

      await loadData();

      setActionConfirmSuccess(
        isSuspending
          ? "Website berhasil di-suspend!"
          : "Website berhasil diaktifkan!",

        isSuspending
          ? `${site.domain} sekarang berstatus Suspended di RenewalPro.`
          : `${site.domain} sekarang berstatus Aktif di RenewalPro.`
      );

    } catch (error) {

      setActionConfirmError(
        error.message || "Gagal mengubah status website."
      );
    }
  }

  // ==========================================
  // DELETE WEBSITE
  // ==========================================

  async function deleteSite(site) {

    const confirmed = await askActionConfirm({

      variant: "danger",

      eyebrow: "Hapus data website",

      title: "Hapus website ini?",

      message:
        `Data ${site.domain} akan dihapus dari daftar website. Riwayat perpanjangan tetap tersimpan, tetapi relasi website dilepas. Tindakan ini tidak dapat dibatalkan.`,

      confirmText: "Ya, hapus website",

      icon: "×"
    });

    if (!confirmed) return;

    try {

      await logActivity(
        site.id,
        "delete",
        `Data website ${site.domain} dihapus.`
      );

      const { error } = await sb
        .from("websites")
        .delete()
        .eq("id", site.id);

      if (error) throw error;

      await loadData();

      setActionConfirmSuccess(
        "Website berhasil dihapus!",
        `${site.domain} sudah dihapus dari daftar website RenewalPro.`
      );

    } catch (error) {

      setActionConfirmError(
        error.message || "Gagal menghapus website."
      );
    }
  }

  // ==========================================
  // EXPORT CSV
  // ==========================================

  function exportCsv() {

    if (!websites.length) {

      toast(
        "Belum ada data untuk diekspor.",
        "error"
      );

      return;
    }

    const rows = [[
      "Nama Website",
      "Domain",
      "Pelanggan",
      "Tanggal Mulai",
      "Tanggal Kedaluwarsa",
      "Biaya",
      "Status",
      "Catatan"
    ]];

    websites.forEach(site => {

      rows.push([
        site.name,
        site.domain,
        site.customer,
        site.start_date,
        site.expiry_date,
        site.price,
        statusOf(site),
        site.notes || ""
      ]);

    });

    const safeCell = value => {

      let text = String(value ?? "");

      if (/^[=+@\-]/.test(text)) {
        text = "'" + text;
      }

      return `"${text.replace(/"/g, '""')}"`;
    };

    const csv = rows
      .map(row => row.map(safeCell).join(","))
      .join("\r\n");

    const blob = new Blob(
      ["\uFEFF" + csv],
      { type: "text/csv;charset=utf-8" }
    );

    const url = URL.createObjectURL(blob);

    const anchor = document.createElement("a");

    anchor.href = url;
    anchor.download = "renewalpro-websites.csv";

    anchor.click();

    URL.revokeObjectURL(url);
  }

  // ==========================================
  // LOGOUT
  // ==========================================

  async function signOut() {

    try {

      const { error } = await sb.auth.signOut();

      if (error) throw error;

      currentUser = null;

      showOnly("loginView");

    } catch (error) {

      toast(
        error.message || "Gagal logout.",
        "error"
      );
    }
  }

  // ==========================================
  // EVENT LISTENERS
  // ==========================================

  function bindEvents() {

    // ========================================
    // LOGIN WITH LOADING
    // ========================================

    $("loginForm").addEventListener(
      "submit",
      async event => {

        event.preventDefault();

        if ($("loginBtn").disabled) return;

        $("loginError").textContent = "";

        setLoginLoading(
          true,
          "Menghubungkan ke server dan memverifikasi akun..."
        );

        try {

          const { data, error } =
            await sb.auth.signInWithPassword({

              email: $("loginEmail").value.trim(),

              password: $("loginPassword").value

            });

          if (error) throw error;

          // CEK ADMIN

          const allowed =
            await ensureAdmin(data.user);

          if (!allowed) {

            await sb.auth.signOut();

            currentUser = null;

            showOnly("deniedView");

            return;
          }

          // LOGIN BERHASIL

          currentUser = data.user;

          setLoginSuccess();

          // TAMPILKAN SUKSES SEBENTAR
          await new Promise(resolve => {
            setTimeout(resolve, 650);
          });

          // MASUK DASHBOARD
          await enterApp();

        } catch (error) {

          $("loginError").textContent =
            error.message ||
            "Login gagal. Periksa email dan password.";

        } finally {

          setLoginLoading(false);
        }

      }
    );

    // LOGOUT

    $("deniedLogout").addEventListener(
      "click",
      signOut
    );

    $("logoutBtn").addEventListener(
      "click",
      signOut
    );

    // ADD WEBSITE

    $("addBtn").addEventListener("click", () => {
      openSiteModal();
    });

    // FORM

    $("siteForm").addEventListener(
      "submit",
      saveSite
    );

    $("renewForm").addEventListener(
      "submit",
      renewSite
    );

    // RENEWAL PERIOD

    $("renewPeriod").addEventListener("change", () => {

      $("customDaysWrap").hidden =
        $("renewPeriod").value !== "custom";

    });

    // CLOSE MODALS

    document.querySelectorAll("[data-close]").forEach(button => {

      button.addEventListener("click", () => {

        $(button.dataset.close).classList.remove("show");

      });

    });

    // MODAL BACKDROP

    document.querySelectorAll(".modal-backdrop").forEach(modal => {

      modal.addEventListener("click", event => {

        if (event.target !== modal) return;

        if (modal.id === "actionConfirmModal") {

          if (actionConfirmMode !== "loading") {
            closeActionConfirm(false);
          }

        } else {

          modal.classList.remove("show");
        }

      });

    });

    // CONFIRM CANCEL

    $("actionConfirmCancel").addEventListener("click", () => {

      if (actionConfirmMode === "confirm") {
        closeActionConfirm(false);
      }

    });

    // CONFIRM CLOSE

    $("actionConfirmClose").addEventListener("click", () => {

      if (actionConfirmMode !== "loading") {
        closeActionConfirm(false);
      }

    });

    // CONFIRM ACCEPT

    $("actionConfirmAccept").addEventListener("click", () => {

      // CONFIRMATION TO LOADING

      if (actionConfirmMode === "confirm") {

        const resolve = actionConfirmResolver;

        actionConfirmResolver = null;

        setActionConfirmLoading();

        if (resolve) {
          resolve(true);
        }

        return;
      }

      // CLOSE SUCCESS OR ERROR

      if (
        actionConfirmMode === "success" ||
        actionConfirmMode === "error"
      ) {

        closeActionConfirm(false);
      }

    });

    // ESCAPE KEY

    document.addEventListener("keydown", event => {

      if (
        event.key === "Escape" &&
        $("actionConfirmModal").classList.contains("show") &&
        actionConfirmMode !== "loading"
      ) {

        closeActionConfirm(false);
      }

    });

    // FILTER NAVIGATION

    document.querySelectorAll(
      ".filter-chip, .top-nav-link"
    ).forEach(button => {

      button.addEventListener("click", () => {

        currentFilter = button.dataset.filter;

        if ($("statusFilter")) {
          $("statusFilter").value = "all";
        }

        document.querySelectorAll(".top-nav-link").forEach(nav => {

          nav.classList.toggle(
            "active",
            nav === button
          );

        });

        render();

      });

    });

    // SEARCH

    $("searchInput").addEventListener(
      "input",
      render
    );

    $("statusFilter").addEventListener(
      "change",
      render
    );

    $("sortFilter").addEventListener(
      "change",
      render
    );

    // EXPORT

    $("exportBtn").addEventListener(
      "click",
      exportCsv
    );

    // WEBSITE ACTION BUTTONS

    $("websiteRows").addEventListener("click", event => {

      const button =
        event.target.closest("[data-action]");

      if (!button) return;

      const site = websites.find(
        item => item.id === button.dataset.id
      );

      if (!site) return;

      if (button.dataset.action === "edit") {
        openSiteModal(site);
      }

      if (button.dataset.action === "renew") {
        openRenewModal(site);
      }

      if (button.dataset.action === "status") {
        changeStatus(site, button.dataset.status);
      }

      if (button.dataset.action === "delete") {
        deleteSite(site);
      }

    });

    // AUTO FORMAT MONEY

    document.querySelectorAll("[data-money]").forEach(input => {

      input.addEventListener("input", () => {

        input.value =
          formatMoneyInput(input.value);

      });

      input.addEventListener("blur", () => {

        if (!input.value.trim()) {
          input.value = "0";
        }

      });

    });
  }

  // ==========================================
  // ENTER DASHBOARD
  // ==========================================

  async function enterApp() {

    showOnly("appShell");

    const email = currentUser?.email || "admin";

    $("logoutBtn").textContent =
      initials(email);

    try {

      await loadData(true);

      $("globalMessage").hidden = true;

    } catch (error) {

      $("globalMessage").hidden = false;

      $("globalMessage").textContent =
        "Gagal mengambil data Supabase: " +
        (error.message ||
          "Periksa schema, RLS, dan konfigurasi.");

      toast(
        "Gagal memuat data dari Supabase.",
        "error"
      );
    }
  }

  // ==========================================
  // APPLICATION INITIALIZATION
  // ==========================================

  async function boot() {

    if (!configReady) {

      showOnly("configView");

      return;
    }

    if (!window.supabase?.createClient) {

      showOnly("configView");

      return;
    }

    sb = window.supabase.createClient(
      cfg.supabaseUrl,
      cfg.supabaseKey,
      {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      }
    );

    bindEvents();

    const {
      data: { session }
    } = await sb.auth.getSession();

    if (session?.user) {

      try {

        const allowed =
          await ensureAdmin(session.user);

        if (allowed) {

          currentUser = session.user;

          await enterApp();

        } else {

          await sb.auth.signOut();

          showOnly("deniedView");
        }

      } catch (error) {

        showOnly("loginView");

        $("loginError").textContent =
          error.message;

      }

    } else {

      showOnly("loginView");
    }

    sb.auth.onAuthStateChange(event => {

      if (event === "SIGNED_OUT") {

        currentUser = null;

        showOnly("loginView");
      }

    });
  }

  // ==========================================
  // START APPLICATION
  // ==========================================

  boot();

})();

const loginView = document.getElementById("loginView");
const dashboardView = document.getElementById("dashboardView");
const loginForm = document.getElementById("loginForm");
const loginError = document.getElementById("loginError");
const passwordInput = document.getElementById("password");
const searchInput = document.getElementById("searchInput");
const citizenshipFilter = document.getElementById("citizenshipFilter");
const fromDate = document.getElementById("fromDate");
const toDate = document.getElementById("toDate");
const registrationsBody = document.getElementById("registrationsBody");
const totalCount = document.getElementById("totalCount");
const capacityMeta = document.getElementById("capacityMeta");
const adminError = document.getElementById("adminError");

function fillCitizenshipFilter() {
  const options = ['<option value="">ყველა</option>'].concat(
    window.COUNTRIES.map((country) => `<option value="${country}">${country}</option>`)
  );
  citizenshipFilter.innerHTML = options.join("");
}

function queryString() {
  const params = new URLSearchParams();
  if (searchInput.value.trim()) params.set("q", searchInput.value.trim());
  if (citizenshipFilter.value) params.set("citizenship", citizenshipFilter.value);
  if (fromDate.value) params.set("from", fromDate.value);
  if (toDate.value) params.set("to", toDate.value);
  const query = params.toString();
  return query ? `?${query}` : "";
}

function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("ka-GE");
}

function renderRows(records) {
  if (!records.length) {
    registrationsBody.innerHTML = `<tr><td colspan="9">რეგისტრაციები ვერ მოიძებნა.</td></tr>`;
    return;
  }

  registrationsBody.innerHTML = records
    .map(
      (record, index) => `
        <tr>
          <td>${index + 1}</td>
          <td>${escapeHtml(record.fullName)}</td>
          <td>${escapeHtml(record.phone)}</td>
          <td>${escapeHtml(record.email)}</td>
          <td>${escapeHtml(record.dateOfBirth)}</td>
          <td>${escapeHtml(record.citizenship)}</td>
          <td>${escapeHtml(record.gender)}</td>
          <td>${escapeHtml(formatDate(record.registeredAt))}</td>
          <td>${escapeHtml(record.status)}</td>
        </tr>`
    )
    .join("");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function loadRegistrations() {
  adminError.textContent = "";
  const response = await fetch(`/api/admin/registrations${queryString()}`, {
    credentials: "same-origin",
  });
  if (response.status === 401) {
    showLogin();
    return;
  }
  const result = await response.json();
  if (!response.ok || !result.ok) {
    adminError.textContent = "მონაცემების ჩატვირთვა ვერ მოხერხდა.";
    return;
  }
  totalCount.textContent = `${result.total} რეგისტრაცია`;
  if (result.capacity) {
    capacityMeta.textContent = `${result.capacity.taken} / ${result.capacity.capacity} · ${result.capacity.remaining} დარჩენილი · ${result.capacity.status}`;
  }
  renderRows(result.records);
}

function showLogin() {
  loginView.hidden = false;
  dashboardView.hidden = true;
}

function showDashboard() {
  loginView.hidden = true;
  dashboardView.hidden = false;
}

async function checkSession() {
  const response = await fetch("/api/admin/session", { credentials: "same-origin" });
  const result = await response.json();
  if (result.authenticated) {
    showDashboard();
    await loadRegistrations();
  } else {
    showLogin();
  }
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  loginError.textContent = "";
  const response = await fetch("/api/admin/login", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: passwordInput.value }),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) {
    loginError.textContent = result.message === "Invalid password." ? "პაროლი არასწორია." : "შესვლა ვერ მოხერხდა.";
    return;
  }
  passwordInput.value = "";
  showDashboard();
  await loadRegistrations();
});

document.getElementById("logoutBtn").addEventListener("click", async () => {
  await fetch("/api/admin/logout", { method: "POST", credentials: "same-origin" });
  showLogin();
});

document.getElementById("exportCsv").addEventListener("click", () => {
  window.location.href = `/api/admin/export.csv${queryString()}`;
});

document.getElementById("exportExcel").addEventListener("click", () => {
  window.location.href = `/api/admin/export.xls${queryString()}`;
});

["input", "change"].forEach((eventName) => {
  searchInput.addEventListener(eventName, loadRegistrations);
  citizenshipFilter.addEventListener(eventName, loadRegistrations);
  fromDate.addEventListener(eventName, loadRegistrations);
  toDate.addEventListener(eventName, loadRegistrations);
});

fillCitizenshipFilter();
checkSession();

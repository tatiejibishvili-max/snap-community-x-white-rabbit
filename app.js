const TOTAL_STEPS = 5;
const LANG_KEY = "snap-wr-lang";

const state = {
  lang: "en",
  screen: "intro",
  step: 1,
  submitting: false,
  idempotencyKey: "",
  capacity: { full: false },
  calendarMonth: new Date().getMonth(),
  calendarYear: new Date().getFullYear() - 18,
  form: {
    fullName: "",
    phone: "",
    email: "",
    dateOfBirth: "",
    citizenship: "Georgia",
    gender: "",
  },
};

function dict() {
  return window.I18N[state.lang] || window.I18N.en;
}

function t(key) {
  return dict()[key];
}

function te(key) {
  return dict().errors[key];
}

function countryLabel(country) {
  if (state.lang === "ka") return window.COUNTRY_KA[country] || country;
  return country;
}

function detectLang() {
  const saved = localStorage.getItem(LANG_KEY);
  if (saved === "ka" || saved === "en") return saved;
  return navigator.language && navigator.language.toLowerCase().startsWith("ka") ? "ka" : "en";
}

const screens = {
  intro: document.querySelector('[data-screen="intro"]'),
  form: document.querySelector('[data-screen="form"]'),
  success: document.querySelector('[data-screen="success"]'),
};

const els = {
  getStarted: document.getElementById("getStarted"),
  capacityFull: document.getElementById("capacityFull"),
  form: document.getElementById("registrationForm"),
  nextBtn: document.getElementById("nextBtn"),
  backBtn: document.getElementById("backBtn"),
  stepLabel: document.getElementById("stepLabel"),
  progressFill: document.getElementById("progressFill"),
  fullName: document.getElementById("fullName"),
  phone: document.getElementById("phone"),
  email: document.getElementById("email"),
  dateOfBirth: document.getElementById("dateOfBirth"),
  dateDisplay: document.getElementById("dateDisplay"),
  dateTrigger: document.getElementById("dateTrigger"),
  calendar: document.getElementById("calendar"),
  calendarGrid: document.getElementById("calendarGrid"),
  monthSelect: document.getElementById("monthSelect"),
  yearSelect: document.getElementById("yearSelect"),
  prevMonth: document.getElementById("prevMonth"),
  nextMonth: document.getElementById("nextMonth"),
  citizenship: document.getElementById("citizenship"),
  countryDisplay: document.getElementById("countryDisplay"),
  countryTrigger: document.getElementById("countryTrigger"),
  countryMenu: document.getElementById("countryMenu"),
  countrySearch: document.getElementById("countrySearch"),
  countryList: document.getElementById("countryList"),
  gender: document.getElementById("gender"),
  submitError: document.getElementById("submitError"),
  ageRejection: document.getElementById("ageRejection"),
  citizenshipRejection: document.getElementById("citizenshipRejection"),
  submitRejection: document.getElementById("submitRejection"),
  savingState: document.getElementById("savingState"),
};

function rejectionMessage() {
  return t("rejection") || window.Eligibility.REJECTION_MESSAGE;
}

function showRejection(node, visible) {
  node.hidden = !visible;
  node.textContent = visible ? rejectionMessage() : "";
}

function currentEligibility() {
  return window.Eligibility.evaluateEligibility({
    dateOfBirth: state.form.dateOfBirth,
    citizenship: state.form.citizenship,
  });
}

function renderCapacity() {
  const snapshot = state.capacity;
  els.capacityFull.hidden = !snapshot.full;
  els.capacityFull.textContent = "რეგისტრაციის ადგილები სრულად შევსებულია";
  els.getStarted.disabled = snapshot.full;
  els.getStarted.textContent = snapshot.full ? t("registrationFull") : t("getStarted");
}

async function loadCapacity() {
  try {
    const response = await fetch("/api/capacity");
    const result = await response.json();
    if (response.ok && result.ok) {
      state.capacity = { full: Boolean(result.full) };
      renderCapacity();
    }
  } catch {
    // Keep the last known counter if the request fails.
  }
}

function refreshEligibilityUi() {
  const ageBlocked = Boolean(state.form.dateOfBirth) && !window.Eligibility.isEligibleAge(state.form.dateOfBirth);
  const citizenshipBlocked = window.Eligibility.isRussianCitizenship(state.form.citizenship);
  showRejection(els.ageRejection, ageBlocked);
  showRejection(els.citizenshipRejection, citizenshipBlocked);
  showRejection(els.submitRejection, state.step === 5 && (ageBlocked || citizenshipBlocked));

  const stepBlocked =
    (state.step === 3 && ageBlocked) ||
    (state.step === 4 && citizenshipBlocked) ||
    (state.step === 5 && (ageBlocked || citizenshipBlocked));
  els.nextBtn.disabled = state.submitting || stepBlocked;
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function formatDisplayDate(isoDate) {
  if (!isoDate) return t("datePlaceholder");
  const [year, month, day] = isoDate.split("-");
  return `${day}/${month}/${year}`;
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

function isValidPhone(value) {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15;
}

function setError(id, message) {
  document.getElementById(id).textContent = message || "";
}

function showScreen(nextScreen) {
  const current = screens[state.screen];
  const incoming = screens[nextScreen];
  if (!incoming || current === incoming) return;

  current.classList.add("is-leaving");
  current.classList.remove("is-active");

  window.setTimeout(() => {
    current.hidden = true;
    current.classList.remove("is-leaving");
    incoming.hidden = false;
    incoming.classList.add("is-active");
    state.screen = nextScreen;
    document.body.dataset.screen = nextScreen;
  }, 260);
}

function renderStep() {
  document.querySelectorAll(".step").forEach((step) => {
    const active = Number(step.dataset.step) === state.step;
    step.hidden = !active;
    step.classList.toggle("is-active", active);
  });

  els.stepLabel.textContent = `${state.step} / ${TOTAL_STEPS}`;
  els.progressFill.style.width = `${(state.step / TOTAL_STEPS) * 100}%`;
  els.backBtn.hidden = false;
  els.nextBtn.textContent = state.submitting ? t("saving") : state.step === TOTAL_STEPS ? t("register") : t("next");
  refreshEligibilityUi();
}

function syncInputsFromState() {
  els.fullName.value = state.form.fullName;
  els.phone.value = state.form.phone;
  els.email.value = state.form.email;
  els.dateOfBirth.value = state.form.dateOfBirth;
  els.dateDisplay.textContent = formatDisplayDate(state.form.dateOfBirth);
  els.citizenship.value = state.form.citizenship;
  els.countryDisplay.textContent = countryLabel(state.form.citizenship);
  els.gender.value = state.form.gender;
  document.querySelectorAll(".gender-btn").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.gender === state.form.gender);
  });
}

function validateStep(step) {
  if (step === 1) {
    state.form.fullName = els.fullName.value.trim();
    if (state.form.fullName.length < 2) {
      setError("fullNameError", te("fullName"));
      return false;
    }
    setError("fullNameError", "");
    return true;
  }

  if (step === 2) {
    state.form.phone = els.phone.value.trim();
    state.form.email = els.email.value.trim();
    let valid = true;

    if (!state.form.phone) {
      setError("phoneError", te("phone"));
      valid = false;
    } else if (!isValidPhone(state.form.phone)) {
      setError("phoneError", te("phoneInvalid"));
      valid = false;
    } else {
      setError("phoneError", "");
    }

    if (!state.form.email) {
      setError("emailError", te("email"));
      valid = false;
    } else if (!isValidEmail(state.form.email)) {
      setError("emailError", te("emailInvalid"));
      valid = false;
    } else {
      setError("emailError", "");
    }

    return valid;
  }

  if (step === 3) {
    if (!state.form.dateOfBirth) {
      setError("dateError", te("date"));
      refreshEligibilityUi();
      return false;
    }
    setError("dateError", "");
    if (!window.Eligibility.isEligibleAge(state.form.dateOfBirth)) {
      refreshEligibilityUi();
      return false;
    }
    refreshEligibilityUi();
    return true;
  }

  if (step === 4) {
    if (!state.form.citizenship) {
      setError("citizenshipError", te("citizenship"));
      refreshEligibilityUi();
      return false;
    }
    setError("citizenshipError", "");
    if (window.Eligibility.isRussianCitizenship(state.form.citizenship)) {
      refreshEligibilityUi();
      return false;
    }
    refreshEligibilityUi();
    return true;
  }

  if (step === 5) {
    if (!state.form.gender) {
      setError("genderError", te("gender"));
      return false;
    }
    setError("genderError", "");
    if (!currentEligibility().eligible) {
      refreshEligibilityUi();
      return false;
    }
    return true;
  }

  return true;
}

function fillCalendarControls() {
  const labels = window.innerWidth <= 420 ? dict().monthsShort : dict().months;
  els.monthSelect.innerHTML = labels.map(
    (month, index) => `<option value="${index}">${month}</option>`
  ).join("");

  const currentYear = new Date().getFullYear();
  const years = [];
  for (let year = currentYear; year >= 1920; year -= 1) {
    years.push(`<option value="${year}">${year}</option>`);
  }
  els.yearSelect.innerHTML = years.join("");
}

function renderCalendar() {
  els.monthSelect.value = String(state.calendarMonth);
  els.yearSelect.value = String(state.calendarYear);

  const firstDay = new Date(state.calendarYear, state.calendarMonth, 1);
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(state.calendarYear, state.calendarMonth + 1, 0).getDate();
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const cells = [];
  for (let i = 0; i < startOffset; i += 1) {
    cells.push("<span></span>");
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const iso = `${state.calendarYear}-${pad(state.calendarMonth + 1)}-${pad(day)}`;
    const date = new Date(state.calendarYear, state.calendarMonth, day);
    const disabled = date > today;
    const selected = iso === state.form.dateOfBirth;
    cells.push(
      `<button type="button" data-date="${iso}" ${disabled ? "disabled" : ""} class="${selected ? "is-selected" : ""}">${day}</button>`
    );
  }

  els.calendarGrid.innerHTML = cells.join("");
}

function renderCountries(filter = "") {
  const query = filter.trim().toLowerCase();
  const matches = window.COUNTRIES.filter((country) => {
    const local = countryLabel(country).toLowerCase();
    return country.toLowerCase().includes(query) || local.includes(query);
  });

  els.countryList.innerHTML = matches
    .map(
      (country) =>
        `<li><button type="button" data-country="${country}" class="${country === state.form.citizenship ? "is-active" : ""}">${countryLabel(country)}</button></li>`
    )
    .join("");
}

async function submitRegistration() {
  if (state.submitting) return;
  if (!currentEligibility().eligible) {
    refreshEligibilityUi();
    return;
  }

  state.submitting = true;
  if (!state.idempotencyKey) {
    state.idempotencyKey = `idemp_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
  els.nextBtn.disabled = true;
  els.backBtn.disabled = true;
  els.nextBtn.textContent = t("saving");
  els.submitError.textContent = "";
  els.savingState.hidden = false;
  els.savingState.textContent = t("saving");
  showRejection(els.submitRejection, false);

  try {
    const response = await fetch("/api/registrations", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": state.idempotencyKey,
      },
      body: JSON.stringify(state.form),
    });
    const result = await response.json();

    if (result.code === "ineligible") {
      showRejection(els.submitRejection, true);
      throw new Error("ineligible");
    }

    if (result.code === "capacity_full") {
      throw new Error("capacity_full");
    }

    if (result.code === "duplicate") {
      throw new Error("duplicate");
    }

    if (response.status === 429) {
      throw new Error("rate_limited");
    }

    if (!response.ok || !result.ok) {
      throw new Error(result.message || te("saveFailed"));
    }

    state.idempotencyKey = "";
    if (typeof result.full === "boolean") {
      state.capacity = { full: result.full };
      renderCapacity();
    } else {
      await loadCapacity();
    }
    showScreen("success");
  } catch (error) {
    const message = error.message || "";
    if (message === "ineligible") {
      els.submitError.textContent = "";
    } else if (message === "capacity_full") {
      els.submitError.textContent = "რეგისტრაციის ადგილები სრულად შევსებულია";
      loadCapacity();
    } else if (message === "duplicate") {
      els.submitError.textContent = te("duplicate");
    } else if (message === "rate_limited") {
      els.submitError.textContent = te("save");
    } else if (message === "Registration could not be saved.") {
      els.submitError.textContent = te("saveFailed");
    } else if (message && message !== "Failed to fetch") {
      els.submitError.textContent = message;
    } else {
      els.submitError.textContent = te("save");
    }
    state.submitting = false;
    els.nextBtn.disabled = false;
    els.backBtn.disabled = false;
    els.nextBtn.textContent = t("register");
    els.savingState.hidden = true;
    refreshEligibilityUi();
  }
}

els.getStarted.addEventListener("click", () => {
  if (state.capacity.full) return;
  showScreen("form");
  renderStep();
  syncInputsFromState();
});

els.nextBtn.addEventListener("click", async () => {
  if (!validateStep(state.step) || state.submitting) return;

  if (state.step < TOTAL_STEPS) {
    state.step += 1;
    renderStep();
    return;
  }

  await submitRegistration();
});

els.backBtn.addEventListener("click", () => {
  if (state.submitting) return;
  if (state.step === 1) {
    showScreen("intro");
    return;
  }
  state.step -= 1;
  renderStep();
  syncInputsFromState();
});

els.fullName.addEventListener("input", () => {
  state.form.fullName = els.fullName.value;
});
els.phone.addEventListener("input", () => {
  state.form.phone = els.phone.value;
});
els.email.addEventListener("input", () => {
  state.form.email = els.email.value;
});

els.dateTrigger.addEventListener("click", () => {
  els.calendar.hidden = !els.calendar.hidden;
  if (!els.calendar.hidden) renderCalendar();
});

els.prevMonth.addEventListener("click", () => {
  state.calendarMonth -= 1;
  if (state.calendarMonth < 0) {
    state.calendarMonth = 11;
    state.calendarYear -= 1;
  }
  renderCalendar();
});

els.nextMonth.addEventListener("click", () => {
  state.calendarMonth += 1;
  if (state.calendarMonth > 11) {
    state.calendarMonth = 0;
    state.calendarYear += 1;
  }
  renderCalendar();
});

els.monthSelect.addEventListener("change", () => {
  state.calendarMonth = Number(els.monthSelect.value);
  renderCalendar();
});

els.yearSelect.addEventListener("change", () => {
  state.calendarYear = Number(els.yearSelect.value);
  renderCalendar();
});

els.calendarGrid.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-date]");
  if (!button) return;
  state.form.dateOfBirth = button.dataset.date;
  els.dateOfBirth.value = state.form.dateOfBirth;
  els.dateDisplay.textContent = formatDisplayDate(state.form.dateOfBirth);
  els.calendar.hidden = true;
  setError("dateError", "");
  refreshEligibilityUi();
});

els.countryTrigger.addEventListener("click", () => {
  els.countryMenu.hidden = !els.countryMenu.hidden;
  if (!els.countryMenu.hidden) {
    els.countrySearch.value = "";
    renderCountries();
    els.countrySearch.focus();
  }
});

els.countrySearch.addEventListener("input", () => {
  renderCountries(els.countrySearch.value);
});

els.countryList.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-country]");
  if (!button) return;
  state.form.citizenship = button.dataset.country;
  els.citizenship.value = state.form.citizenship;
  els.countryDisplay.textContent = countryLabel(state.form.citizenship);
  els.countryMenu.hidden = true;
  setError("citizenshipError", "");
  refreshEligibilityUi();
});

document.querySelectorAll(".gender-btn").forEach((button) => {
  button.addEventListener("click", () => {
    state.form.gender = button.dataset.gender;
    els.gender.value = state.form.gender;
    document.querySelectorAll(".gender-btn").forEach((item) => {
      item.classList.toggle("is-active", item === button);
    });
    setError("genderError", "");
  });
});

document.addEventListener("click", (event) => {
  if (!event.target.closest("#calendar") && !event.target.closest("#dateTrigger")) {
    els.calendar.hidden = true;
  }
  if (!event.target.closest("#countrySelect")) {
    els.countryMenu.hidden = true;
  }
});

els.form.addEventListener("submit", (event) => {
  event.preventDefault();
});

function applyLanguage(lang) {
  state.lang = lang === "ka" ? "ka" : "en";
  localStorage.setItem(LANG_KEY, state.lang);
  document.documentElement.lang = state.lang;
  document.body.dataset.lang = state.lang;
  document.title = t("title");

  document.querySelectorAll("[data-i18n]").forEach((node) => {
    node.textContent = t(node.dataset.i18n);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((node) => {
    node.setAttribute("placeholder", t(node.dataset.i18nPlaceholder));
  });
  document.querySelectorAll("[data-i18n-aria]").forEach((node) => {
    node.setAttribute("aria-label", t(node.dataset.i18nAria));
  });

  document.querySelectorAll(".lang-btn").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.lang === state.lang);
  });

  const week = document.getElementById("calendarWeek");
  week.innerHTML = dict().weekdays.map((day) => `<span>${day}</span>`).join("");

  fillCalendarControls();
  renderCalendar();
  renderCountries(els.countrySearch.value);
  renderStep();
  syncInputsFromState();
  refreshEligibilityUi();
  renderCapacity();
}

document.querySelectorAll(".lang-btn").forEach((button) => {
  button.addEventListener("click", () => {
    applyLanguage(button.dataset.lang);
  });
});

document.body.dataset.screen = "intro";
applyLanguage(detectLang());
loadCapacity();

window.addEventListener("resize", () => {
  const selectedMonth = els.monthSelect.value;
  fillCalendarControls();
  els.monthSelect.value = selectedMonth;
});

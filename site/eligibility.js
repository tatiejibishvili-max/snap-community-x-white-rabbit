(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Eligibility = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const TOURNAMENT_DATE = { year: 2027, month: 1, day: 30 };
  const MIN_AGE = 17;
  const REJECTION_MESSAGE = "სამწუხაროდ, თქვენ ვერ დარეგისტრირდებით ტურნირში.";

  const RUSSIA_ALIASES = new Set([
    "russia",
    "russian",
    "russian federation",
    "the russian federation",
    "ru",
    "rus",
    "россия",
    "российская федерация",
    "рф",
    "რუსეთი",
    "რუსეთის ფედერაცია",
  ]);

  function normalizeCountry(value) {
    return String(value || "")
      .normalize("NFKC")
      .trim()
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/[._,()]/g, " ")
      .replace(/\s+/g, " ");
  }

  function isRussianCitizenship(value) {
    const normalized = normalizeCountry(value);
    if (!normalized) return false;
    const compact = normalized.replace(/\s+/g, "");
    if (RUSSIA_ALIASES.has(normalized) || RUSSIA_ALIASES.has(compact)) return true;
    return (
      normalized.includes("russian federation") ||
      normalized.includes("российская федерация") ||
      compact.includes("российскаяфедерация") ||
      normalized.includes("რუსეთის ფედერაცია")
    );
  }

  function parseIsoDate(value) {
    const raw = String(value || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
    const year = Number(raw.slice(0, 4));
    const month = Number(raw.slice(5, 7));
    const day = Number(raw.slice(8, 10));
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return null;
    }
    return { year, month, day };
  }

  function ageOnDate(dateOfBirth, onDate) {
    const birth = parseIsoDate(dateOfBirth);
    if (!birth || !onDate) return null;
    let age = onDate.year - birth.year;
    if (onDate.month < birth.month || (onDate.month === birth.month && onDate.day < birth.day)) {
      age -= 1;
    }
    return age;
  }

  function ageOnTournamentDate(dateOfBirth) {
    return ageOnDate(dateOfBirth, TOURNAMENT_DATE);
  }

  function isEligibleAge(dateOfBirth) {
    const age = ageOnTournamentDate(dateOfBirth);
    return age !== null && age >= MIN_AGE;
  }

  function evaluateEligibility({ dateOfBirth, citizenship }) {
    const reasons = [];
    if (dateOfBirth && !isEligibleAge(dateOfBirth)) reasons.push("age");
    if (citizenship && isRussianCitizenship(citizenship)) reasons.push("citizenship");
    return {
      eligible: reasons.length === 0,
      reasons,
      message: reasons.length ? REJECTION_MESSAGE : "",
    };
  }

  return {
    TOURNAMENT_DATE,
    MIN_AGE,
    REJECTION_MESSAGE,
    normalizeCountry,
    isRussianCitizenship,
    parseIsoDate,
    ageOnDate,
    ageOnTournamentDate,
    isEligibleAge,
    evaluateEligibility,
  };
});

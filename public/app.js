const state = {
  settings: null,
  slots: [],
  reservations: [],
  myReservation: null,
  student: null,
  admin: false
};

const $ = (selector) => document.querySelector(selector);

function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), 2600);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "요청을 처리하지 못했습니다.");
  return data;
}

function formatPhone(phone) {
  const value = String(phone || "");
  if (value.length === 11) return `${value.slice(0, 3)}-${value.slice(3, 7)}-${value.slice(7)}`;
  return value;
}

function formatDate(dateKey) {
  const date = new Date(`${dateKey}T00:00:00`);
  return new Intl.DateTimeFormat("ko-KR", {
    month: "long",
    day: "numeric",
    weekday: "short"
  }).format(date);
}

function groupSlotsByDate(slots) {
  return slots.reduce((acc, slot) => {
    acc[slot.date] ||= [];
    acc[slot.date].push(slot);
    return acc;
  }, {});
}

function reservationFor(slot) {
  return state.reservations.find((item) => item.date === slot.date && item.start === slot.start);
}

function isMine(reservation) {
  return (
    reservation &&
    state.student &&
    state.myReservation &&
    reservation.id === state.myReservation.id
  );
}

function renderStudentShell() {
  $("#academyName").textContent = state.settings.academyName;
  $("#weekRange").textContent = `${state.settings.weekStart} ~ ${state.settings.weekEnd}`;
  $("#noticeMessage").textContent = state.settings.noticeMessage || "예약 완료 후 화면에서 일정을 확인해주세요.";

  if (state.student) {
    $("#loginPanel").classList.add("hidden");
    $("#studentPanel").classList.remove("hidden");
    $("#studentIdentity").textContent = `${state.student.name} / ${formatPhone(state.student.phone)}`;
  } else {
    $("#loginPanel").classList.remove("hidden");
    $("#studentPanel").classList.add("hidden");
  }
}

function renderMyReservation() {
  const box = $("#myReservation");
  if (!state.myReservation) {
    box.innerHTML = "<div><strong>아직 예약된 상담 시간이 없습니다.</strong><p>비어있는 시간을 하나 선택해주세요.</p></div>";
    return;
  }
  const r = state.myReservation;
  box.innerHTML = `
    <div>
      <strong>내 예약: ${formatDate(r.date)} ${r.start}~${r.end}</strong>
      <p>시간을 변경하려면 먼저 기존 예약을 취소해주세요.</p>
    </div>
    <button id="cancelMine" class="danger" type="button">예약 취소</button>
  `;
  $("#cancelMine").addEventListener("click", cancelMine);
}

function renderSchedule() {
  const grouped = groupSlotsByDate(state.slots);
  $("#schedule").innerHTML = Object.entries(grouped)
    .map(([date, slots]) => {
      const reservedCount = slots.filter((slot) => reservationFor(slot)).length;
      return `
        <article class="day-block">
          <div class="day-head">
            <strong>${formatDate(date)}</strong>
            <span class="muted">${reservedCount}/${slots.length} 예약</span>
          </div>
          <div class="slots">
            ${slots.map(renderSlot).join("")}
          </div>
        </article>
      `;
    })
    .join("");

  document.querySelectorAll("[data-reserve]").forEach((button) => {
    button.addEventListener("click", () => reserve(button.dataset.date, button.dataset.start));
  });
}

function renderSlot(slot) {
  const reservation = reservationFor(slot);
  const mine = isMine(reservation);
  const classes = ["slot"];
  if (reservation) classes.push("reserved");
  if (mine) classes.push("mine");
  const label = mine ? "내 예약" : reservation ? "예약 완료" : "예약 가능";
  return `
    <button class="${classes.join(" ")}" type="button" ${reservation ? "disabled" : ""} data-reserve data-date="${slot.date}" data-start="${slot.start}">
      <strong>${slot.start}~${slot.end}</strong>
      <span>${label}</span>
    </button>
  `;
}

function renderAdmin() {
  if (state.admin) {
    $("#adminLoginPanel").classList.add("hidden");
    $("#adminPanel").classList.remove("hidden");
    fillSettings();
    fillManualSelects();
    renderAdminSchedule();
  } else {
    $("#adminLoginPanel").classList.remove("hidden");
    $("#adminPanel").classList.add("hidden");
  }
}

function fillSettings() {
  const form = $("#settingsForm");
  Object.entries(state.settings).forEach(([key, value]) => {
    if (form.elements[key]) form.elements[key].value = value;
  });
}

function fillManualSelects() {
  const dateSelect = $("#manualForm").elements.date;
  const startSelect = $("#manualForm").elements.start;
  const dates = [...new Set(state.slots.map((slot) => slot.date))];
  dateSelect.innerHTML = dates.map((date) => `<option value="${date}">${formatDate(date)}</option>`).join("");

  function syncTimes() {
    const date = dateSelect.value;
    const available = state.slots.filter((slot) => slot.date === date && !reservationFor(slot));
    startSelect.innerHTML = available
      .map((slot) => `<option value="${slot.start}">${slot.start}~${slot.end}</option>`)
      .join("");
  }
  dateSelect.onchange = syncTimes;
  syncTimes();
}

function renderAdminSchedule() {
  $("#reservationCount").textContent = `${state.reservations.length}건 예약`;
  const grouped = groupSlotsByDate(state.slots);
  $("#adminSchedule").innerHTML = Object.entries(grouped)
    .map(([date, slots]) => `
      <article class="day-block">
        <div class="day-head">
          <strong>${formatDate(date)}</strong>
          <span class="muted">${slots.filter((slot) => reservationFor(slot)).length}/${slots.length} 예약</span>
        </div>
        <div class="slots">
          ${slots.map(renderAdminSlot).join("")}
        </div>
      </article>
    `)
    .join("");

  document.querySelectorAll("[data-delete-id]").forEach((button) => {
    button.addEventListener("click", () => deleteReservation(button.dataset.deleteId));
  });
}

function renderAdminSlot(slot) {
  const reservation = reservationFor(slot);
  if (!reservation) {
    return `
      <div class="slot">
        <strong>${slot.start}~${slot.end}</strong>
        <span>비어 있음</span>
      </div>
    `;
  }
  return `
    <div class="slot reserved">
      <strong>${slot.start}~${slot.end}</strong>
      <span class="admin-person">${reservation.name}</span>
      <span class="admin-phone">${formatPhone(reservation.phone)}</span>
      <div class="slot-actions">
        <button class="danger" type="button" data-delete-id="${reservation.id}">취소</button>
      </div>
    </div>
  `;
}

function renderAll() {
  renderStudentShell();
  renderMyReservation();
  renderSchedule();
  renderAdmin();
}

async function bootstrap() {
  const data = await api("/api/bootstrap");
  Object.assign(state, data);
  renderAll();
}

async function reserve(date, start) {
  if (state.myReservation) {
    toast("기존 예약을 취소하고 시간변경을 해주세요.");
    return;
  }
  try {
    await api("/api/reservations", {
      method: "POST",
      body: JSON.stringify({ date, start })
    });
    await bootstrap();
    toast("예약이 완료되었습니다.");
  } catch (error) {
    toast(error.message);
    await bootstrap();
  }
}

async function cancelMine() {
  if (!confirm("예약을 취소할까요?")) return;
  await api("/api/my-reservation", { method: "DELETE" });
  await bootstrap();
  toast("예약이 취소되었습니다.");
}

async function deleteReservation(id) {
  if (!confirm("이 예약을 취소할까요?")) return;
  await api(`/api/admin/reservations/${encodeURIComponent(id)}`, { method: "DELETE" });
  await bootstrap();
  toast("관리자 권한으로 예약을 취소했습니다.");
}

function bindEvents() {
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((item) => item.classList.remove("active"));
      document.querySelectorAll(".view").forEach((item) => item.classList.remove("active"));
      tab.classList.add("active");
      $(`#${tab.dataset.view}View`).classList.add("active");
    });
  });

  $("#loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      await api("/api/login", {
        method: "POST",
        body: JSON.stringify({
          name: form.elements.name.value,
          phone: form.elements.phone.value
        })
      });
      form.reset();
      await bootstrap();
      toast("로그인되었습니다.");
    } catch (error) {
      toast(error.message);
    }
  });

  $("#studentLogout").addEventListener("click", async () => {
    await api("/api/logout", { method: "POST" });
    await bootstrap();
  });

  $("#adminLoginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await api("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({
          username: event.currentTarget.elements.username.value,
          password: event.currentTarget.elements.password.value
        })
      });
      event.currentTarget.reset();
      await bootstrap();
      toast("관리자 모드로 접속했습니다.");
    } catch (error) {
      toast(error.message);
    }
  });

  $("#adminLogout").addEventListener("click", async () => {
    await api("/api/admin/logout", { method: "POST" });
    await bootstrap();
  });

  $("#adminRefresh").addEventListener("click", bootstrap);

  $("#settingsForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const payload = Object.fromEntries(new FormData(form).entries());
    try {
      await api("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify(payload)
      });
      await bootstrap();
      toast("상담 기간 설정을 저장했습니다.");
    } catch (error) {
      toast(error.message);
    }
  });

  $("#manualForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const payload = Object.fromEntries(new FormData(form).entries());
    try {
      await api("/api/admin/reservations", {
        method: "POST",
        body: JSON.stringify(payload)
      });
      form.reset();
      await bootstrap();
      toast("예약을 추가했습니다.");
    } catch (error) {
      toast(error.message);
    }
  });

  $("#clearAll").addEventListener("click", async () => {
    if (!confirm("모든 예약 내역을 삭제할까요? 되돌릴 수 없습니다.")) return;
    await api("/api/admin/reservations", { method: "DELETE" });
    await bootstrap();
    toast("모든 예약 내역을 삭제했습니다.");
  });
}

bindEvents();
bootstrap().catch((error) => toast(error.message));

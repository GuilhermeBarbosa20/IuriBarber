
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

// ========================================
// IURIBARBER — CONFIGURAÇÃO
// ========================================

const db = SUPABASE_URL && SUPABASE_ANON_KEY
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

const $ = id => document.getElementById(id);

const TIME_ZONE = 'Europe/Lisbon';

const state = {
  services: [],
  service: null,
  day: null,
  hour: null,
  offset: 0,
  occupied: [],
  availabilityLoaded: false,
  availabilityDay: null,
  availabilityError: false,
  availabilityRequest: 0,
  submitting: false,
  confirmed: false,
  adminAuthenticated: false,
  adminRequest: 0
};

// ========================================
// UTILITÁRIOS
// ========================================

function esc(value) {
  const element = document.createElement('span');
  element.textContent = String(value ?? '');
  return element.innerHTML;
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function formatDate(date) {
  return (
    `${date.getFullYear()}-` +
    `${pad(date.getMonth() + 1)}-` +
    `${pad(date.getDate())}`
  );
}

function portugalParts(date = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  });

  const parts = formatter.formatToParts(date);

  const get = type =>
    Number(parts.find(part => part.type === type)?.value);

  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute')
  };
}

function todayPortugal() {
  const p = portugalParts();

  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

function addDays(day, amount) {
  const [year, month, date] = day.split('-').map(Number);

  return new Date(
    Date.UTC(year, month - 1, date + amount)
  ).toISOString().slice(0, 10);
}

function dateLabel(day) {
  const [year, month, date] = day.split('-').map(Number);

  return new Date(
    Date.UTC(year, month - 1, date, 12)
  ).toLocaleDateString('pt-PT', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
}

function minutesToHour(minutes) {
  return (
    `${pad(Math.floor(minutes / 60))}:` +
    `${pad(minutes % 60)}`
  );
}

function hourToMinutes(hour) {
  const [hours, minutes] = hour.split(':').map(Number);

  return hours * 60 + minutes;
}

// Converte a hora portuguesa para UTC.
// Inclui a mudança de hora de verão/inverno.

function portugalToUTC(day, minutes) {
  const [year, month, date] = day.split('-').map(Number);

  const wanted = Date.UTC(
    year,
    month - 1,
    date,
    Math.floor(minutes / 60),
    minutes % 60
  );

  let timestamp = wanted;

  for (let i = 0; i < 4; i++) {
    const p = portugalParts(new Date(timestamp));

    const actual = Date.UTC(
      p.year,
      p.month - 1,
      p.day,
      p.hour,
      p.minute
    );

    timestamp += wanted - actual;
  }

  return timestamp;
}

function showMessage(message, success = false) {
  const element = $('msg');

  if (!element) return;

  element.classList.remove('hid');
  element.textContent = message;

  element.style.border = success
    ? '1px solid #8ff0b0'
    : '1px solid transparent';
}

function resetCaptcha() {
  if (!window.turnstile || !$('turnstile')) return;

  try {
    window.turnstile.reset('#turnstile');
  } catch (error) {
    console.warn('Turnstile:', error);
  }
}

function getCaptchaToken() {
  if (!window.turnstile || !$('turnstile')) return '';

  try {
    return window.turnstile.getResponse('#turnstile') || '';
  } catch {
    return '';
  }
}

// ========================================
// FIM DA PARTE 1
// A SEGUIR: SERVIÇOS REAIS DO SUPABASE
// ========================================

// ========================================
// SERVIÇOS
// ========================================

function renderServices() {
  const list = $('svcl');
  const choices = $('svc');

  if (list) {
    list.innerHTML = state.services.map(service => `
      <a href="#marcar" data-id="${service.id}">
        <b>${esc(service.name)}</b>
        <span>${service.duration_minutes} min</span>
        <em>${Number(service.price).toFixed(2)} €</em>
      </a>
    `).join('');

    list.onclick = event => {
      const item = event.target.closest('[data-id]');

      if (item) chooseService(item.dataset.id);
    };
  }

  if (choices) {
    choices.innerHTML = state.services.map(service => `
      <button
        type="button"
        class="chip ${state.service?.id === service.id ? 'on' : ''}"
        data-id="${service.id}"
      >
        ${esc(service.name)} ·
        ${Number(service.price).toFixed(2)} €
      </button>
    `).join('');

    choices.onclick = event => {
      const item = event.target.closest('[data-id]');

      if (item) chooseService(item.dataset.id);
    };
  }
}

function chooseService(id) {
  state.service =
    state.services.find(service => service.id === Number(id)) ||
    null;

  state.hour = null;
  state.confirmed = false;

  renderServices();
  renderHours();
  updateSummary();
}

async function loadServices() {
  const list = $('svcl');
  const choices = $('svc');

  if (list) list.textContent = 'A carregar serviços...';
  if (choices) choices.textContent = 'A carregar serviços...';

  if (!db) {
    state.services = [];
    state.service = null;
    state.hour = null;

    renderServices();
    renderHours();
    updateSummary();

    if (list) {
      list.textContent =
        'Serviços temporariamente indisponíveis.';
    }

    if (choices) {
      choices.textContent =
        'Serviços temporariamente indisponíveis.';
    }

    console.error('Supabase não configurado.');
    return;
  }

  const { data, error } = await db
    .from('services')
    .select('id,name,duration_minutes,price,active')
    .eq('active', true)
    .order('id', { ascending: true });

  if (error) {
    console.error('Erro ao carregar serviços:', error);

    state.services = [];
    state.service = null;
    state.hour = null;

    renderServices();
    renderHours();
    updateSummary();

    if (list) {
      list.textContent =
        'Não foi possível carregar os serviços. Tenta novamente.';
    }

    if (choices) {
      choices.textContent =
        'Não foi possível carregar os serviços. Tenta novamente.';
    }

    return;
  }

  state.services = data || [];

  if (state.service) {
    state.service =
      state.services.find(
        service => service.id === state.service.id
      ) || null;
  }

  if (!state.service) {
    state.hour = null;
  }

  renderServices();
  renderHours();
  updateSummary();

  if (!state.services.length) {
    if (list) {
      list.textContent =
        'Ainda não existem serviços disponíveis.';
    }

    if (choices) {
      choices.textContent =
        'Ainda não existem serviços disponíveis.';
    }
  }
}

// ========================================
// FIM DA PARTE 2
// A SEGUIR: CALENDÁRIO
// ========================================

// ========================================
// CALENDÁRIO
// ========================================

function renderCalendar() {
  const container = $('calDays');
  if (!container) return;

  const today = todayPortugal();
  const maxDay = addDays(today, 30);

  const [yearToday, monthToday] =
    today.split('-').map(Number);

  const month = new Date(
    yearToday,
    monthToday - 1 + state.offset,
    1
  );

  if ($('monthLabel')) {
    $('monthLabel').textContent =
      month.toLocaleDateString('pt-PT', {
        month: 'long',
        year: 'numeric'
      });
  }

  if ($('prevMonth')) {
    $('prevMonth').disabled = state.offset === 0;
  }

  if ($('nextMonth')) {
    $('nextMonth').disabled = state.offset >= 1;
  }

  let html = '';

  // O calendário começa ao domingo.
  const firstWeekday = month.getDay();

  for (let i = 0; i < firstWeekday; i++) {
    html += '<span></span>';
  }

  const totalDays = new Date(
    month.getFullYear(),
    month.getMonth() + 1,
    0
  ).getDate();

  for (let day = 1; day <= totalDays; day++) {
    const date = new Date(
      month.getFullYear(),
      month.getMonth(),
      day
    );

    const value = formatDate(date);

    // Domingo fechado; sábado aberto.
    const disabled =
      value < today ||
      value > maxDay ||
      date.getDay() === 0;

    html += `
      <button
        type="button"
        class="cal-day
          ${disabled ? 'off' : ''}
          ${state.day === value ? 'on' : ''}"
        data-day="${value}"
        ${disabled ? 'disabled' : ''}
      >
        ${day}
      </button>
    `;
  }

  container.innerHTML = html;

  container.onclick = event => {
    const button = event.target.closest('[data-day]');

    if (!button || button.disabled) return;

    state.day = button.dataset.day;
    state.hour = null;
    state.confirmed = false;

    renderCalendar();
    updateSummary();
    loadAvailability();
  };
}

// ========================================
// DISPONIBILIDADE REAL
// ========================================

async function loadAvailability() {
  if (!state.day) return;

  const day = state.day;
  const requestId = ++state.availabilityRequest;

  state.availabilityLoaded = false;
  state.availabilityDay = null;
  state.availabilityError = false;
  state.occupied = [];
  state.hour = null;

  renderHours();
  updateSummary();

  if (!db) {
    state.availabilityError = true;
    renderHours();
    return;
  }

  const dayStart = new Date(`${day}T00:00:00Z`);

  const from = new Date(
    Math.max(dayStart.getTime(), Date.now())
  );

  const to = new Date(
    `${addDays(day, 1)}T00:00:00Z`
  );

  if (from >= to) {
    state.availabilityError = true;
    renderHours();
    return;
  }

  try {
    const { data, error } = await db.rpc(
      'get_unavailable_intervals',
      {
        p_from: from.toISOString(),
        p_to: to.toISOString()
      }
    );

    if (
      requestId !== state.availabilityRequest ||
      state.day !== day
    ) {
      return;
    }

    if (error) {
      console.error('Erro de disponibilidade:', error);
      state.availabilityError = true;
      renderHours();
      return;
    }

    state.occupied = data || [];
    state.availabilityDay = day;
    state.availabilityLoaded = true;

    renderHours();

  } catch (error) {
    if (
      requestId !== state.availabilityRequest ||
      state.day !== day
    ) {
      return;
    }

    console.error('Erro de ligação:', error);

    state.availabilityError = true;
    renderHours();
  }
}

// ========================================
// HORÁRIOS
// ========================================

function getSlots() {
  if (
    !state.service ||
    !state.day ||
    !state.availabilityLoaded ||
    state.availabilityDay !== state.day
  ) {
    return [];
  }

  const duration = Number(
    state.service.duration_minutes
  );

  const today = todayPortugal();
  const now = portugalParts();

  const currentMinutes =
    now.hour * 60 + now.minute;

  const slots = [];

  for (const [opening, closing] of [
    [600, 780],
    [900, 1140]
  ]) {
    for (
      let minute = opening;
      minute + duration <= closing;
      minute += 30
    ) {
      const hour = minutesToHour(minute);

      const start = portugalToUTC(
        state.day,
        minute
      );

      const end = start + duration * 60000;

      const past =
        state.day < today ||
        (
          state.day === today &&
          minute <= currentMinutes
        );

      const occupied = state.occupied.some(booking => {
        const bookingStart =
          new Date(booking.starts_at).getTime();

        const bookingEnd =
          new Date(booking.ends_at).getTime();

        return start < bookingEnd && end > bookingStart;
      });

      slots.push({
        hour,
        past,
        occupied,
        disabled: past || occupied
      });
    }
  }

  return slots;
}

function renderHours() {
  const container = $('hrs');
  if (!container) return;

  if (!state.day || !state.service) {
    container.textContent =
      'Escolhe primeiro um serviço e um dia.';
    return;
  }

  if (state.availabilityError) {
    container.textContent =
      'Não foi possível consultar os horários. ' +
      'Escolhe novamente o dia para tentar outra vez.';
    return;
  }

  if (
    !state.availabilityLoaded ||
    state.availabilityDay !== state.day
  ) {
    container.textContent =
      'A consultar disponibilidade...';
    return;
  }

  const slots = getSlots();

  container.innerHTML = slots.map(slot => `
    <button
      type="button"
      class="chip ${state.hour === slot.hour ? 'on' : ''}"
      data-time="${slot.hour}"
      ${slot.disabled ? 'disabled' : ''}
    >
      ${slot.hour}${slot.occupied ? ' · Ocupado' : ''}
    </button>
  `).join('');

  container.onclick = event => {
    const button = event.target.closest('[data-time]');

    if (!button || button.disabled) return;

    state.hour = button.dataset.time;
    state.confirmed = false;

    renderHours();
    updateSummary();
  };
}

// ========================================
// RESUMO
// ========================================

function updateSummary() {
  if ($('tS')) {
    $('tS').textContent = state.service?.name || '–';
  }

  if ($('tW')) {
    $('tW').textContent = state.day
      ? dateLabel(state.day) +
        (state.hour ? ` às ${state.hour}` : '')
      : '–';
  }

  const button = $('go');

  if (button) {
    button.disabled =
      state.submitting ||
      state.confirmed ||
      !db ||
      !state.service ||
      !state.day ||
      !state.hour ||
      !state.availabilityLoaded;

    button.textContent = state.submitting
      ? 'A confirmar...'
      : state.confirmed
        ? 'Marcação confirmada'
        : 'Confirmar marcação';
  }
}

// ========================================
// FIM DA PARTE 3
// ========================================

async function sendBooking() {

  if (state.submitting || state.confirmed) return;

  const service = state.service;
  const day = state.day;
  const hour = state.hour;

  if (!db || !service || !day || !hour) {
    showMessage('Escolhe o serviço, o dia e a hora.');
    return;
  }

  const name = ($('nm')?.value || '').trim();
  const phone = ($('tl')?.value || '').trim();

  if (name.length < 2 || name.length > 100) {
    showMessage('Introduz um nome válido.');
    return;
  }

  if (!/^\+?[0-9 ]{9,16}$/.test(phone)) {
    showMessage('Introduz um telemóvel válido.');
    return;
  }

  const captchaToken = getCaptchaToken();

  if (!captchaToken) {
    showMessage('Completa a verificação de segurança.');
    return;
  }

  const slot = getSlots().find(
    item => item.hour === hour
  );

  if (!slot || slot.disabled) {
    showMessage(
      'Este horário já não está disponível. Escolhe outro.'
    );

    await loadAvailability();
    resetCaptcha();
    return;
  }

  const startsAt = new Date(
    portugalToUTC(day, hourToMinutes(hour))
  ).toISOString();

  state.submitting = true;
  updateSummary();

  try {
    const response = await fetch(
      `${SUPABASE_URL}/functions/v1/bright-service`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': SUPABASE_ANON_KEY
        },
        body: JSON.stringify({
          service_id: service.id,
          name,
          phone,
          starts_at: startsAt,
          captcha_token: captchaToken
        })
      }
    );

    const result = await response
      .json()
      .catch(() => ({}));

    if (!response.ok || !result.success) {
      showMessage(
        result.error ||
        `Não foi possível confirmar a marcação (${response.status}).`
      );

      resetCaptcha();

      if (response.status === 409) {
        await loadAvailability();
      }

      return;
    }

    state.confirmed = true;

    showMessage(
      `Marcação confirmada! ${name}, esperamos por ti ` +
      `no dia ${dateLabel(day)} às ${hour}. ` +
      'Para cancelar, contacta a barbearia pelo WhatsApp ' +
      '(+351 912 591 703).',
      true
    );

    console.log('Marcação criada:', result.booking_id);

  } catch (error) {
    console.error('Erro ao confirmar marcação:', error);

    showMessage(
      'Erro de ligação. Antes de tentares novamente, ' +
      'confirma com a barbearia se a marcação foi registada.'
    );

    resetCaptcha();

  } finally {
    state.submitting = false;
    updateSummary();
  }
}

function renderGallery() {

  const container = $('gal');

  if (!container) return;

  const examples = [
    ['Degradê', '#3a49ff'],
    ['Barba', '#24242b'],
    ['Clássico', '#404048'],
    ['Textura', '#222244']
  ];

  container.innerHTML = examples.map(([name, color]) => `
    <figure>
      <div
        class="ph"
        style="--a:${color};--b:#080808"
      >
        ${esc(name)}
      </div>
    </figure>
  `).join('');
}

// ========================================
// NAVEGAÇÃO
// ========================================

const PAGES = [
  'inicio',
  'servicos',
  'trabalhos',
  'marcar',
  'contactos',
  'admin'
];

function route() {

  const requested = location.hash.replace('#', '');

  const page = PAGES.includes(requested)
    ? requested
    : 'inicio';

  for (const name of PAGES) {
    const section = $(`p-${name}`);

    if (section) {
      section.classList.toggle('on', name === page);
    }
  }

  document.querySelectorAll('[data-r]').forEach(link => {
    link.classList.toggle(
      'act',
      link.dataset.r === page
    );
  });

  if (page === 'servicos' || page === 'marcar') {
    loadServices();
  }

  window.scrollTo(0, 0);
}

// ========================================
// ADMIN — APRESENTAÇÃO
// ========================================

function adminMessage(message) {

  const element = $('authMsg');

  if (element) {
    element.textContent = message;
  }
}

function showAdminLogin(message = '') {

  state.adminAuthenticated = false;

  $('adminLoginBox')?.classList.remove('hid');
  $('gestao')?.classList.add('hid');

  // Compatibilidade com o HTML anterior.
  if (!$('adminLoginBox')) {
    $('loginPanel')?.classList.remove('hid');
  }

  if ($('adminBookings')) {
    $('adminBookings').replaceChildren();
  }

  if (message) {
    adminMessage(message);
  }
}

function showAdminDashboard() {

  state.adminAuthenticated = true;

  $('adminLoginBox')?.classList.add('hid');
  $('gestao')?.classList.remove('hid');

  // Compatibilidade com o HTML anterior.
  if (!$('adminLoginBox')) {
    $('loginPanel')?.classList.add('hid');
  }

  if ($('adminPassword')) {
    $('adminPassword').value = '';
  }

  // Mantém o utilizador na página Admin.
  if (window.location.hash !== '#admin') {
    window.location.hash = '#admin';
  }
}

// ========================================
// ADMIN — PERMISSÕES
// ========================================

async function checkAdminAccess(user) {

  if (!db || !user?.id) return false;

  const { data, error } = await db
    .from('admin_users')
    .select('user_id')
    .eq('user_id', user.id)
    .maybeSingle();

  if (error) {
    console.error(
      'Erro ao verificar permissões de administrador:',
      error
    );

    return false;
  }

  return Boolean(data);
}

// ========================================
// FIM DA PARTE 5
// A PARTE 6 COMEÇA EM:
// async function adminLogin()
// ========================================

async function adminLogin() {
  if (!db) {
    adminMessage('Supabase não configurado.');
    return;
  }

  const email = ($('adminEmail')?.value || '').trim();
  const password = $('adminPassword')?.value || '';

  if (!email || !password) {
    adminMessage(
      'Introduz o email e a palavra-passe.'
    );
    return;
  }

  const button = $('adminLogin');

  if (button) {
    button.disabled = true;
    button.textContent = 'A entrar...';
  }

  const requestId = ++state.adminRequest;

  try {
    const { data, error } =
      await db.auth.signInWithPassword({
        email,
        password
      });

    if (requestId !== state.adminRequest) return;

    if (error || !data?.user) {
      adminMessage(
        'Email ou palavra-passe incorretos.'
      );
      return;
    }

    const allowed = await checkAdminAccess(data.user);

    if (requestId !== state.adminRequest) return;

    if (!allowed) {
      await db.auth.signOut();

      showAdminLogin(
        'Esta conta não tem acesso ao painel.'
      );
      return;
    }

    showAdminDashboard();

    await adminLoadFilteredAgenda();

  } catch (error) {
    console.error('Erro no login:', error);

    adminMessage(
      'Não foi possível iniciar sessão. Tenta novamente.'
    );

  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = 'Entrar';
    }
  }
}

// ========================================
// ADMIN — RECUPERAR SESSÃO
// ========================================

async function restoreAdminSession() {
  if (!db) {
    showAdminLogin('Supabase não configurado.');
    return;
  }

  const requestId = ++state.adminRequest;

  try {
    const { data, error } = await db.auth.getUser();

    if (requestId !== state.adminRequest) return;

    if (error || !data?.user) {
      showAdminLogin(
        'Entra com a conta autorizada do barbeiro.'
      );
      return;
    }

    const allowed = await checkAdminAccess(data.user);

    if (requestId !== state.adminRequest) return;

    if (!allowed) {
      showAdminLogin(
        'Esta conta não tem acesso ao painel.'
      );
      return;
    }

    showAdminDashboard();

    await adminLoadFilteredAgenda();

  } catch (error) {
    console.error('Erro ao recuperar sessão:', error);

    showAdminLogin(
      'Não foi possível verificar a sessão.'
    );
  }
}

// ========================================
// ADMIN — PREPARAR PAINEL
// ========================================

function setupAdminPanel() {
  const panel = $('gestao');

  if (!panel) return;

  let container = $('adminBookings');

  if (!container) {
    container = document.createElement('div');
    container.id = 'adminBookings';
    container.style.marginTop = '24px';
    panel.appendChild(container);
  }

  let logoutButton = $('adminLogout');

  if (!logoutButton) {
    logoutButton = document.createElement('button');
    logoutButton.id = 'adminLogout';
    logoutButton.type = 'button';
    logoutButton.className = 'pill line';
    logoutButton.textContent = 'Terminar sessão';

    panel.prepend(logoutButton);
  }

  logoutButton.onclick = adminLogout;
}

// ========================================
// ADMIN — CONSULTAR MARCAÇÕES
// ========================================

async function loadAdminBookings() {
  const container = $('adminBookings');

  if (!container || !db || !state.adminAuthenticated) {
    return;
  }

  container.textContent = 'A carregar marcações...';

  const { data, error } = await db
    .from('bookings')
    .select(`
      id,
      customer_name,
      customer_phone,
      starts_at,
      ends_at,
      status,
      services(name)
    `)
    .order('starts_at', { ascending: true })
    .limit(200);

  if (!state.adminAuthenticated) {
    container.replaceChildren();
    return;
  }

  if (error) {
    console.error('Erro na agenda:', error);

    container.textContent =
      'Não foi possível carregar as marcações.';
    return;
  }

  if (!data?.length) {
    container.textContent =
      'Ainda não existem marcações.';
    return;
  }

  container.innerHTML = `
    <h3 style="margin-bottom:16px">
      Agenda do barbeiro
    </h3>

    ${data.map(booking => {
      const date = new Date(
        booking.starts_at
      ).toLocaleString('pt-PT', {
        timeZone: TIME_ZONE,
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });

      const status = booking.status === 'confirmed'
        ? 'Confirmada'
        : 'Cancelada';

      return `
        <div style="
          padding:18px;
          margin-bottom:12px;
          border:1px solid #34343d;
          border-radius:14px;
          background:#1b1b20;
        ">
          <strong>${esc(date)}</strong>

          <p style="margin:8px 0">
            Serviço:
            ${esc(booking.services?.name || 'Serviço')}
          </p>

          <p style="margin:8px 0">
            Cliente:
            ${esc(booking.customer_name)}
          </p>

          <p style="margin:8px 0">
            Telemóvel:
            ${esc(booking.customer_phone)}
          </p>

          <p style="margin:8px 0">
            Estado: ${status}
          </p>

          ${booking.status === 'confirmed'
            ? `
              <button
                type="button"
                class="chip"
                data-cancel="${booking.id}"
              >
                Cancelar marcação
              </button>
            `
            : ''}
        </div>
      `;
    }).join('')}
  `;

  container.onclick = async event => {
    const button = event.target.closest('[data-cancel]');

    if (!button || button.disabled) return;

    button.disabled = true;

    try {
      await cancelAdminBooking(button.dataset.cancel);
    } finally {
      button.disabled = false;
    }
  };
}

// ========================================
// ADMIN — CANCELAR MARCAÇÕES
// ========================================

async function cancelAdminBooking(id) {
  if (!db || !state.adminAuthenticated) return;

  const confirmed = window.confirm(
    'Tens a certeza de que queres cancelar esta marcação?'
  );

  if (!confirmed) return;

  const { data, error } = await db
    .from('bookings')
    .update({ status: 'cancelled' })
    .eq('id', id)
    .eq('status', 'confirmed')
    .select('id');

  if (error) {
    console.error('Erro ao cancelar:', error);

    window.alert(
      'Não foi possível cancelar a marcação.'
    );
    return;
  }

  if (!data?.length) {
    window.alert(
      'A marcação já foi alterada ou não está disponível.'
    );

    await adminLoadFilteredAgenda();
    return;
  }

  window.alert('Marcação cancelada com sucesso.');

  await adminLoadFilteredAgenda();

  // Atualiza os horários disponíveis para os clientes.
  if (state.day) {
    await loadAvailability();
  }
}

// ========================================
// ADMIN — TERMINAR SESSÃO
// ========================================

async function adminLogout() {
  if (!db) return;

  const button = $('adminLogout');

  if (button) {
    button.disabled = true;
    button.textContent = 'A sair...';
  }

  try {
    const { error } = await db.auth.signOut();

    if (error) {
      console.error('Erro ao terminar sessão:', error);

      window.alert(
        'Não foi possível terminar a sessão.'
      );
      return;
    }

    ++state.adminRequest;

    showAdminLogin('Sessão terminada.');

    if ($('adminEmail')) {
      $('adminEmail').value = '';
    }

    if ($('adminPassword')) {
      $('adminPassword').value = '';
    }

    window.location.hash = '#admin';

  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = 'Terminar sessão';
    }
  }
}

function setupAdmin() {

  showAdminLogin(
    'A verificar a sessão de administrador...'
  );

  const loginButton = $('adminLogin');

  if (loginButton) {
    loginButton.disabled = false;
    loginButton.onclick = adminLogin;
  }

  const passwordInput = $('adminPassword');

  if (passwordInput) {
    passwordInput.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        adminLogin();
      }
    });
  }

  setupAdminPanel();

  // Reconhece automaticamente sessões já iniciadas.
  restoreAdminSession();

  // Se a sessão terminar noutro separador,
  // esconde os dados privados neste separador.
  if (db) {
    db.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || !session) {
        ++state.adminRequest;

        showAdminLogin(
          'Entra com a conta autorizada do barbeiro.'
        );
      }
    });
  }
}

// ========================================
// INICIALIZAÇÃO DO SITE
// ========================================

function init() {

  const marquee = $('mq');

  if (marquee) {
    marquee.textContent = (
      'Degradê ✦ Barba ✦ Navalha ✦ ' +
      'Toalha quente ✦ Corte clássico ✦ '
    ).repeat(6);
  }

  state.services = [];

  renderServices();
  renderCalendar();
  renderHours();
  renderGallery();
  updateSummary();

  setupAdmin();

  route();

  window.addEventListener('hashchange', route);

  for (const [id, delta] of [
    ['prevMonth', -1],
    ['nextMonth', 1]
  ]) {
    const button = $(id);

    if (!button) continue;

    button.onclick = () => {
      state.offset = Math.max(
        0,
        Math.min(1, state.offset + delta)
      );

      state.day = null;
      state.hour = null;
      state.confirmed = false;

      state.availabilityRequest++;
      state.availabilityLoaded = false;
      state.availabilityDay = null;
      state.availabilityError = false;
      state.occupied = [];

      renderCalendar();
      renderHours();
      updateSummary();
    };
  }

  if ($('go')) {
    $('go').onclick = sendBooking;
  }

  loadServices();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}

// ========================================
// IURIBARBER — EXTENSÕES DO PAINEL ADMIN
// ========================================

// Converter data e hora portuguesa para ISO UTC.

function adminDateTime(day, hour) {

  return new Date(

    portugalToUTC(day, hourToMinutes(hour))

  ).toISOString();

}



function adminFormatDate(iso) {

  return new Date(iso).toLocaleString('pt-PT', {

    timeZone: 'Europe/Lisbon',

    day: '2-digit',

    month: '2-digit',

    year: 'numeric',

    hour: '2-digit',

    minute: '2-digit'

  });

}



function adminSetMessage(id, message) {

  const element = $(id);

  if (element) element.textContent = message;

}



// ========================================

// BLOQUEIOS

// ========================================



async function adminLoadBlocks() {

  if (!db || !state.adminAuthenticated) return;



  const container = $('blockList');

  if (!container) return;



  const { data, error } = await db

    .from('blocked_periods')

    .select('id,starts_at,ends_at,reason')

    .gte('ends_at', new Date().toISOString())

    .order('starts_at');



  if (error) {

    container.textContent =

      'Não foi possível carregar os bloqueios.';

    console.error(error);

    return;

  }



  container.replaceChildren();



  if (!data?.length) {

    container.textContent =

      'Não existem períodos bloqueados.';

    return;

  }



  for (const block of data) {

    const row = document.createElement('div');

    row.className = 'block-row';



    const info = document.createElement('span');



    info.textContent =

      `${adminFormatDate(block.starts_at)} — ` +

      `${adminFormatDate(block.ends_at)}` +

      (block.reason ? ` · ${block.reason}` : '');



    const button = document.createElement('button');

    button.type = 'button';

    button.className = 'chip';

    button.textContent = 'Remover';



    button.onclick = async () => {

      if (!confirm('Remover este bloqueio?')) return;



      button.disabled = true;



      const { data: removed, error } = await db.rpc(

        'admin_remove_block',

        { p_id: block.id }

      );



      if (error || !removed) {

        alert('Não foi possível remover o bloqueio.');

        button.disabled = false;

        return;

      }



      await adminLoadBlocks();



      if (state.day) await loadAvailability();

    };



    row.append(info, button);

    container.appendChild(row);

  }

}



async function adminSaveBlock() {

  if (!db || !state.adminAuthenticated) return;



  const day = $('blockDay')?.value;

  const start = $('blockStart')?.value;

  const end = $('blockEnd')?.value;

  const reason = $('blockReason')?.value.trim() || '';



  if (!day || !start || !end) {

    adminSetMessage(

      'blockMsg',

      'Preenche o dia e as horas.'

    );

    return;

  }



  if (hourToMinutes(end) <= hourToMinutes(start)) {

    adminSetMessage(

      'blockMsg',

      'A hora de fim tem de ser posterior ao início.'

    );

    return;

  }



  const button = $('blockSave');

  if (button) button.disabled = true;



  try {

    const { error } = await db.rpc(

      'admin_create_block',

      {

        p_starts_at: adminDateTime(day, start),

        p_ends_at: adminDateTime(day, end),

        p_reason: reason

      }

    );



    if (error) {

      console.error(error);



      adminSetMessage(

        'blockMsg',

        error.message.includes('marcação confirmada')

          ? 'Já existe uma marcação confirmada nesse período.'

          : `Não foi possível bloquear: ${error.message}`

      );



      return;

    }



    adminSetMessage(

      'blockMsg',

      'Período bloqueado com sucesso.'

    );



    await adminLoadBlocks();



    if (state.day) await loadAvailability();

  } finally {

    if (button) button.disabled = false;

  }

}

async function adminLoadServices() {
  if (!db || !state.adminAuthenticated) return;

  const container = $('adminServices');
  if (!container) return;

  container.textContent = 'A carregar serviços...';

  const { data, error } = await db
    .from('services')
    .select('id,name,price,duration_minutes,active')
    .order('id');

  if (!state.adminAuthenticated) return;

  if (error) {
    console.error('Erro ao carregar serviços:', error);
    container.textContent = 'Não foi possível carregar os serviços.';
    return;
  }

  const services = data || [];
  container.replaceChildren();

  const list = document.createElement('div');
  const editor = document.createElement('div');
  editor.hidden = true;
  container.append(list, editor);

  function button(text, className = 'chip') {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = className;
    el.textContent = text;
    return el;
  }

  function showList() {
    editor.hidden = true;
    list.hidden = false;
    list.replaceChildren();

    const add = button('+ Adicionar serviço', 'pill');
    add.style.marginBottom = '18px';
    add.onclick = () => showEditor(null);
    list.appendChild(add);

    if (!services.length) {
      const empty = document.createElement('p');
      empty.textContent = 'Ainda não existem serviços.';
      list.appendChild(empty);
    }

    for (const service of services) {
      const row = button('');
      row.style.cssText = `
        width:100%;display:flex;align-items:center;
        justify-content:space-between;gap:12px;text-align:left;
        padding:16px;margin-bottom:10px;border-radius:12px;
        border:1px solid #383943;background:#252630;
      `;

      const details = document.createElement('span');
      details.style.cssText = 'display:grid;gap:5px;';
      const title = document.createElement('strong');
      title.textContent = service.name;
      const subtitle = document.createElement('small');
      subtitle.textContent =
        `${service.duration_minutes} min · ${Number(service.price).toFixed(2)} €` +
        (service.active ? '' : ' · Inativo');
      details.append(title, subtitle);

      const arrow = document.createElement('span');
      arrow.textContent = '›';
      arrow.style.fontSize = '26px';
      row.append(details, arrow);
      row.onclick = () => showEditor(service);
      list.appendChild(row);
    }
  }

  function showEditor(service) {
    list.hidden = true;
    editor.hidden = false;
    editor.replaceChildren();

    const back = button('← Voltar à lista');
    back.style.marginBottom = '18px';
    back.onclick = showList;

    const heading = document.createElement('h3');
    heading.textContent = service ? 'Editar serviço' : 'Adicionar serviço';
    heading.style.marginBottom = '18px';
    editor.append(back, heading);

    function field(labelText, type, value) {
      const wrapper = document.createElement('div');
      wrapper.style.marginBottom = '12px';
      const label = document.createElement('label');
      label.textContent = labelText;
      const input = document.createElement('input');
      input.type = type;
      input.value = value;
      input.required = true;
      if (type === 'number') {
        input.min = labelText === 'Preço (€)' ? '0' : '1';
        input.step = labelText === 'Preço (€)' ? '0.01' : '1';
      }
      wrapper.append(label, input);
      editor.appendChild(wrapper);
      return input;
    }

    const name = field('Nome do serviço', 'text', service?.name ?? '');
    name.maxLength = 100;
    const price = field('Preço (€)', 'number', service?.price ?? '');
    const duration = field('Duração (minutos)', 'number', service?.duration_minutes ?? 30);

    const activeLabel = document.createElement('label');
    activeLabel.style.cssText = 'display:flex;align-items:center;gap:10px;margin:15px 0;';
    const active = document.createElement('input');
    active.type = 'checkbox';
    active.checked = service?.active ?? true;
    active.style.cssText = 'width:auto;margin:0;accent-color:#4857ff;';
    activeLabel.append(active, document.createTextNode('Serviço ativo'));
    editor.appendChild(activeLabel);

    const save = button('Guardar serviço', 'pill');
    save.style.width = '100%';
    save.onclick = async () => {
      const newName = name.value.trim();
      const newPrice = Number(price.value);
      const newDuration = Number(duration.value);
      if (
        !newName || price.value === '' || duration.value === '' ||
        !Number.isFinite(newPrice) || newPrice < 0 ||
        !Number.isInteger(newDuration) || newDuration <= 0
      ) {
        alert('Preenche corretamente o nome, preço e duração.');
        return;
      }

      save.disabled = true;
      const payload = {
        name: newName,
        price: newPrice,
        duration_minutes: newDuration,
        active: active.checked
      };
      try {
        const result = service
          ? await db.from('services').update(payload).eq('id', service.id)
          : await db.from('services').insert(payload);
        if (result.error) {
          console.error('Erro ao guardar serviço:', result.error);
          alert('Não foi possível guardar: ' + result.error.message);
          return;
        }
        adminSetMessage('serviceMsg', 'Serviço guardado com sucesso.');
        await loadServices();
        await adminLoadServices();
      } catch (error) {
        console.error(error);
        alert('Ocorreu um erro ao guardar o serviço.');
      } finally {
        save.disabled = false;
      }
    };
    editor.appendChild(save);

    if (service) {
      const remove = button(service.active ? 'Eliminar serviço' : 'Reativar serviço');
      remove.style.cssText = `
        width:100%;margin-top:12px;
        border:1px solid ${service.active ? '#a33' : '#4857ff'};
        color:${service.active ? '#ff9b9b' : '#bfc5ff'};
      `;
      remove.onclick = async () => {
        const nextActive = !service.active;
        if (!confirm(nextActive
          ? `Queres reativar "${service.name}"?`
          : `Queres retirar "${service.name}" das marcações? O histórico será preservado.`)) return;
        remove.disabled = true;
        try {
          const { error } = await db.from('services')
            .update({ active: nextActive }).eq('id', service.id);
          if (error) {
            console.error(error);
            alert('Não foi possível alterar o serviço.');
            return;
          }
          adminSetMessage('serviceMsg', nextActive
            ? 'Serviço reativado.'
            : 'Serviço retirado das marcações.');
          await loadServices();
          await adminLoadServices();
        } finally {
          remove.disabled = false;
        }
      };
      editor.appendChild(remove);
    }
  }

  showList();
}

async function adminLoadFilteredAgenda() {

  if (!db || !state.adminAuthenticated) return;



  const container = $('adminBookings');

  if (!container) return;



  let filterBar = $('adminFilters');



  if (!filterBar) {

    filterBar = document.createElement('div');

    filterBar.id = 'adminFilters';

    filterBar.style.cssText = `

      display:flex;

      gap:12px;

      flex-wrap:wrap;

      margin:18px 0;

    `;



    const day = document.createElement('input');

    day.type = 'date';

    day.id = 'adminFilterDay';

    day.style.width = '190px';



    const status = document.createElement('select');

    status.id = 'adminFilterStatus';

    status.style.cssText = `

      padding:12px;

      border-radius:10px;

      background:#252630;

      color:white;

      border:1px solid #484a55;

    `;



    for (const [value, label] of [

      ['all', 'Todas'],

      ['confirmed', 'Confirmadas'],

      ['cancelled', 'Canceladas']

    ]) {

      const option = document.createElement('option');

      option.value = value;

      option.textContent = label;

      status.appendChild(option);

    }



    const clear = document.createElement('button');

    clear.type = 'button';

    clear.className = 'chip';

    clear.textContent = 'Limpar filtros';



    clear.onclick = () => {

      day.value = '';

      status.value = 'all';

      adminLoadFilteredAgenda();

    };



    day.onchange = adminLoadFilteredAgenda;

    status.onchange = adminLoadFilteredAgenda;



    filterBar.append(day, status, clear);



    container.before(filterBar);

  }



  const day = $('adminFilterDay')?.value || '';

  const status = $('adminFilterStatus')?.value || 'all';



  let query = db

    .from('bookings')

    .select(`

      id,

      customer_name,

      customer_phone,

      starts_at,

      ends_at,

      status,

      services(name)

    `)

    .order('starts_at', { ascending: true })

    .limit(200);



  if (day) {

    const start = adminDateTime(day, '00:00');

    const end = adminDateTime(addDays(day, 1), '00:00');



    query = query

      .gte('starts_at', start)

      .lt('starts_at', end);

  }



  if (status !== 'all') {

    query = query.eq('status', status);

  }



  const { data, error } = await query;



  if (!state.adminAuthenticated) return;



  if (error) {

    console.error(error);

    container.textContent =

      'Não foi possível carregar a agenda.';

    return;

  }



  container.replaceChildren();



  const heading = document.createElement('h3');

  heading.textContent =

    `Agenda do barbeiro (${data?.length || 0})`;



  heading.style.marginBottom = '18px';

  container.appendChild(heading);



  if (!data?.length) {

    const empty = document.createElement('p');

    empty.textContent =

      'Não existem marcações para estes filtros.';

    container.appendChild(empty);

    return;

  }



  for (const booking of data) {

    const card = document.createElement('div');



    card.style.cssText = `

      padding:18px;

      margin-bottom:12px;

      border:1px solid #34343d;

      border-radius:14px;

      background:#1b1b20;

    `;



    const title = document.createElement('strong');

    title.textContent = adminFormatDate(

      booking.starts_at

    );



    card.appendChild(title);



    for (const [label, value] of [

      ['Serviço', booking.services?.name || 'Serviço'],

      ['Cliente', booking.customer_name],

      ['Telemóvel', booking.customer_phone],

      [

        'Estado',

        booking.status === 'confirmed'

          ? 'Confirmada'

          : 'Cancelada'

      ]

    ]) {

      const p = document.createElement('p');

      p.style.margin = '8px 0';

      p.textContent = `${label}: ${value}`;

      card.appendChild(p);

    }



    if (booking.status === 'confirmed') {

      const cancel = document.createElement('button');

      cancel.className = 'chip';

      cancel.type = 'button';

      cancel.textContent = 'Cancelar marcação';



      cancel.onclick = async () => {

        await cancelAdminBooking(booking.id);

        await adminLoadFilteredAgenda();

      };



      card.appendChild(cancel);

    }



    container.appendChild(card);

  }

}



// ========================================

// ATUALIZAR O PAINEL

// ========================================



async function adminRefreshManagement() {

  if (!state.adminAuthenticated) return;



  await Promise.all([

    adminLoadBlocks(),

    adminLoadServices(),

    adminLoadFilteredAgenda()

  ]);

}



// Ligar os novos controlos.

if ($('blockSave')) {

  $('blockSave').onclick = adminSaveBlock;

}



// Observar quando o painel fica visível,

// tanto no login como na recuperação da sessão.

const adminPanelElement = $('gestao');



if (adminPanelElement) {

  let previousVisible = false;



  const observer = new MutationObserver(() => {

    const visible =

      !adminPanelElement.classList.contains('hid') &&

      state.adminAuthenticated;



    if (visible && !previousVisible) {

      adminRefreshManagement();

    }



    if (!visible && previousVisible) {

      $('adminFilters')?.remove();



      if ($('blockList')) {

        $('blockList').replaceChildren();

      }



      if ($('adminServices')) {

        $('adminServices').replaceChildren();

      }

    }



    previousVisible = visible;

  });



  observer.observe(adminPanelElement, {

    attributes: true,

    attributeFilter: ['class']

  });



  if (

    state.adminAuthenticated &&

    !adminPanelElement.classList.contains('hid')

  ) {

    adminRefreshManagement();

  }

}

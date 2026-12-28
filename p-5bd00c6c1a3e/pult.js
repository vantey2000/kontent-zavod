/* Пульт: первая вкладка планера, вид «Приборы». Главная карточка денег со шкалой до цели и риской темпа,
   под ней сетка 2х2 плиток (одно крупное число и одна строка смысла), нажатие на плитку раскрывает
   подробности блока в ящике под сеткой. Цифры приходят снимком сборщика из ящика planer-relay (GET /pult),
   шифр и ключ те же, что у дел планера. Файл подключается после app.js и пользуется его именами
   (store, password, decrypt, fetchBlob, RELAY, DATA, VIEW, render, entries, dayObj, localToday).
   Наружу отдаёт три имени: renderPult, loadPult, pultSync. Всё остальное живёт внутри обёртки */
(function () {
  'use strict';
  const NB = '\u00a0';                 /* неразрывный пробел: записан кодом, чтобы редактор не превратил его в обычный */
  const INCOME_ON = true;              /* кнопка «Записать доход»: шторка планера шлёт боту команду «/доход …» (см. openIncome) */
  const STALE_MIN = 45;                /* снимок старше трёх прогонов сборщика считаем давним */

  /* числа и подписи: общие помощники вида */
  const FMT = {
    /* 1234567 -> «1 234 567» с неразрывными пробелами */
    num(n) { return n == null ? '' : String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, NB); },
    money(n) { return n == null ? '' : this.num(n) + NB + '₽'; },
    /* 901373 -> «901 тыс.», 5952 -> «5 952», 1250000 -> «1,25 млн» */
    short(n) {
      if (n == null) return '';
      if (n >= 1e6) return String(Math.round(n / 1e4) / 100).replace('.', ',') + NB + 'млн';
      if (n >= 1e5) return Math.round(n / 1e3) + NB + 'тыс.';
      if (n >= 1e4) return String(Math.round(n / 100) / 10).replace('.', ',') + NB + 'тыс.';
      return this.num(n);
    },
    /* минуты -> «7 ч 11 мин» */
    dur(min) { if (min == null) return ''; const h = Math.floor(min / 60), m = min % 60; return (h ? h + NB + 'ч ' : '') + m + NB + 'мин'; },
    esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); },
  };
  const f = () => FMT;
  const esc = (s) => FMT.esc(s);
  const MON_NOM = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
  const WD = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];

  /* 1 день, 2 дня, 5 дней */
  function plural(n, one, few, many) {
    const a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b === 1) return one;
    if (b >= 2 && b <= 4) return few;
    return many;
  }
  const MON3 = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  /* время и дата берутся из самой строки снимка (её смещение = пояс сборщика, как в текстах тревог),
     а не из часов телефона: в поездке «с 17:43» в тревоге и на плитках не разойдутся */
  const hm = (iso) => { const m = /T(\d{2}):(\d{2})/.exec(iso || ''); return m ? m[1] + ':' + m[2] : ''; };
  const day = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? (+m[3]) + NB + MON3[+m[2] - 1] : ''; };
  /* прирост со знаком: минус - обычный дефис, как во всех текстах */
  const delta = (n) => (n == null ? '' : (n > 0 ? '+' : n < 0 ? '-' : '') + f().num(Math.abs(n)));
  /* хвост из одного короткого слова не отрывается от строки: «порог 0,5», «с 17:43» */
  const glue = (s) => String(s || '').replace(/ (\S{1,6})$/, NB + '$1');
  const hhmm = (min) => String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
  const dateOf = (s) => new Date(s + 'T12:00:00');
  const daysBetween = (a, b) => Math.round((dateOf(b) - dateOf(a)) / 86400000);
  const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  /* возраст в минутах -> «2 мин», «7 ч», «4 дн» */
  function age(min) {
    if (min == null) return '';
    if (min < 60) return Math.round(min) + NB + 'мин';
    if (min < 1440) return Math.round(min / 60) + NB + 'ч';
    return Math.round(min / 1440) + NB + 'дн';
  }
  const tag = (txt, cls) => '<span class="p-tagx ' + (cls || '') + '">' + esc(txt) + '</span>';
  const lamp = (st, label) => '<i class="p-lamp p-' + st + '" role="img" aria-label="' + esc(label) + '"></i>';
  /* деньги крупно: число Oswald, знак рубля мельче */
  const bigMoney = (n) => '<span class="p-num">' + f().num(n) + '</span><span class="p-rub">₽</span>';

  /* ---------- деньги: главная карточка ---------- */
  function moneyCard(B) {
    const mb = B.money || {};
    const m = mb.data || {};
    if (mb.status === 'empty' || !m.month || m.month.sum == null) {
      return '<article class="p-money p-card"><div class="p-head"><span class="p-lbl">Деньги</span></div>' +
        '<p class="p-nodata">Нет данных о деньгах: сборщик ещё ни разу их не прислал</p>' +
        (INCOME_ON ? '<div class="p-acts"><button class="btn p-btn" type="button" data-p-income="1">Записать доход</button></div>' : '') + '</article>';
    }
    /* цель есть, только если она больше нуля: без неё нет ни шкалы, ни «цель взята», ни темпа */
    const goal = m.goal > 0 ? m.goal : null, sum = m.month.sum, pc = m.pace || {};
    const mon = m.day ? MON_NOM[dateOf(m.day).getMonth()] : '';
    const val = (n) => (n != null ? f().money(n) : '<span class="p-nd">нет данных</span>');
    const left = pc.dim != null && pc.dom != null ? pc.dim - pc.dom + 1 : null;
    /* темп называем, только если сборщик его посчитал и цель задана: иначе «в темпе» было бы выдумкой */
    const st = goal && { ahead: 1, on: 1, behind: 1 }[pc.state] ? pc.state : '';
    const stWord = { ahead: 'опережаем', on: 'в темпе', behind: 'отстаём' }[st];
    const chip = !st ? ''
      : st === 'behind'
        ? '<span class="p-pace p-behind">' + stWord + (pc.diff != null ? NB + delta(pc.diff) + NB + '₽' : '') + '</span>'
        : '<span class="p-pace p-' + st + '">' + stWord + (pc.diff > 0 ? NB + delta(pc.diff) + NB + '₽' : '') + '</span>';

    /* шкала: деления 0..цель, факт, зона недобора до темпа, риска «где должны быть сегодня» */
    const cap = Math.max(goal || 0, sum, 1);
    const pos = (v) => Math.max(0, Math.min(100, v / cap * 100));
    const xF = pos(sum), xE = pos(pc.expected || 0);
    let ticks = '';
    for (let i = 0; i <= 5; i++) {
      const v = goal * i / 5;
      ticks += '<span class="p-tick' + (i === 5 ? ' p-end' : '') + '" style="left:' + pos(v) + '%"><b>' +
        (i === 0 ? '0' : Math.round(v / 1000)) + '</b></span>';
    }
    let minor = '';
    for (let i = 1; i < 10; i++) if (i % 2) minor += '<i style="left:' + pos(goal * i / 10) + '%"></i>';
    const gap = st === 'behind' && xE > xF
      ? '<span class="p-gap" style="left:' + xF + '%;width:' + (xE - xF) + '%"></span>' : '';
    const markAlign = xE > 55 ? ' p-r' : '';
    const hasExp = pc.expected != null;
    const scale = !goal ? '' :
      '<div class="p-scale" role="img" aria-label="' + esc('Месяц ' + f().money(sum) + ' из ' + f().money(goal) + (hasExp ? ', по темпу сегодня должно быть ' + f().money(pc.expected) : '')) + '">' +
        (hasExp ? '<div class="p-mark' + markAlign + '" style="left:' + xE + '%"><span>по темпу ' + esc(f().short(pc.expected)) + '</span></div>' : '') +
        '<div class="p-track"><span class="p-fill" style="width:' + xF + '%"></span>' + gap + '<span class="p-minor">' + minor + '</span></div>' +
        (hasExp ? '<div class="p-pin" style="left:' + xE + '%"></div>' : '') +
        '<div class="p-ticks">' + ticks + '</div>' +
      '</div>';

    const need = !goal || (goal - sum > 0 && pc.need_per_day == null) ? ''
      : goal - sum <= 0
        ? '<p class="p-need p-done">Цель месяца взята</p>'
        : '<p class="p-need' + (st === 'behind' ? ' p-warn' : '') + '">Нужно <b>' + f().money(pc.need_per_day) + '</b> в день' +
          (left != null ? '<span>осталось ' + left + NB + plural(left, 'день', 'дня', 'дней') + '</span>' : '') + '</p>';

    /* источник не ответил в этот прогон: сумма по нему взята с прошлой сверки (не «не продаётся») */
    const fNames = (m.by || []).filter((r) => (m.failed || []).indexOf(r.id) >= 0).map((r) => r.name);
    const fl = (m.failed || []).length
      ? '<span class="p-amb p-blk">' + (fNames.length ? esc(fNames.join(', ')) : 'Источник денег') + ': нет ответа, ' +
        (fNames.length > 1 ? 'суммы старые' : 'сумма старая') + '</span>' : '';
    const unc = m.unconfirmed || fl
      ? '<p class="p-unc">' + (m.unconfirmed ? 'из них ' + f().money(m.unconfirmed) + ' не сверено' : '') + fl + '</p>' : '';
    const failed = '';
    const staleNote = mb.status === 'stale'
      ? '<p class="p-unc p-warn">цифры с ' + hm(mb.at) + ', сборщик денег не ответил</p>' : '';

    const cell = (lbl, val, sub) => '<div class="p-cell"><span class="p-lbl">' + lbl + '</span><b>' + val + '</b>' + (sub ? '<span class="p-sub">' + sub + '</span>' : '') + '</div>';
    return '<article class="p-money p-card">' +
      '<div class="p-head"><span class="p-lbl">Деньги' + (mon ? ' · ' + mon : '') + '</span>' + chip + '</div>' +
      '<div class="p-big">' + bigMoney(sum) + '<span class="p-of">' + (goal ? 'из ' + f().money(goal) : 'цель не задана') + '</span></div>' +
      unc + failed + staleNote +
      scale + need +
      '<div class="p-cells">' +
        cell('Сегодня', val((m.today || {}).sum), m.day ? esc(day(m.day)) : '') +
        cell('7 дней', val((m.d7 || {}).sum)) +
        cell('Прогноз', val(pc.forecast)) +
      '</div>' +
      '<div class="p-acts">' +
        '<button class="btn p-btn" type="button" data-p-tile="money" aria-expanded="false" aria-controls="p-drawer">' +
          '<span class="p-ta" data-p-ta="Показать состав" data-p-tc="Свернуть состав">Показать состав</span></button>' +
        (INCOME_ON ? '<button class="btn p-btn p-pri" type="button" data-p-income="1">Записать доход</button>' : '') +
      '</div>' +
    '</article>';
  }

  /* ---------- общее для плиток ---------- */
  function todayYmd(P) { return P.today || ymd(new Date()); }
  /* минуты от полуночи «сейчас» для дел дня: часы устройства, если день совпадает с днём планера */
  function nowMinutes(P, S) {
    const d = new Date();
    if (ymd(d) === todayYmd(P)) return d.getHours() * 60 + d.getMinutes();
    const u = new Date(S.updated || Date.now());
    if (ymd(u) === todayYmd(P)) return u.getHours() * 60 + u.getMinutes();
    return 0;
  }
  function agenda(P, nowMin) {
    const list = (P.entries || []).slice().sort((a, b) => a.s - b.s);
    const next = list.find((e) => !e.done && e.e > nowMin) || null;
    return { list, next, done: P.done_today || 0, total: P.total_today != null ? P.total_today : list.length };
  }
  /* неделя зала в снимке бывает прошлой (снимок из памяти телефона после выходных, давний блок): тогда на текущей
     неделе тренировок ноль, а не число прошлой. known = трекер прислал и план, и счёт недели */
  function gymWeek(g, today) {
    const w = g.week || {};
    const back = (dateOf(today).getDay() + 6) % 7;            /* сколько дней прошло с понедельника */
    const cur = !!w.start && daysBetween(w.start, today) >= 0 && daysBetween(w.start, today) < 7;
    return { known: g.plan_week != null && w.done != null, cur, plan: g.plan_week, done: cur ? (w.done || 0) : 0,
      days: cur ? (w.days || []) : [], start: cur ? w.start : addDays(today, -back), left: 7 - (cur ? daysBetween(w.start, today) : back) };
  }
  function gymState(g, today) {
    if (!g || !g.week) return 'none';
    const gw = gymWeek(g, today);
    const left = gw.left;
    const need = (gw.plan || 0) - gw.done;
    if (need <= 0) return 'ok';
    const lastAgo = g.last ? daysBetween(g.last, today) : 99;
    return need > left || lastAgo > 7 ? 'amber' : 'ok';
  }

  /* последние шаги и последний сон из блока здоровья. null = телефон ещё ничего не присылал */
  function healthNow(B, ctx) {
    const hb = B.health || {}, hd = hb.data || {};
    const days = (hd.days || []).filter((d) => d && d.d && d.d <= ctx.today);
    if (hb.status === 'empty' || !days.length) return null;
    const back = days.slice().reverse();
    const st = back.find((d) => d.steps != null), sl = back.find((d) => d.sleep_min != null);
    if (!st && !sl) return null;
    const push = hd.last_push || '';
    /* stepsPart: шаги прошлого дня так и остались неполными (на следующий день телефон их не пересчитал) */
    return { steps: st ? st.steps : null, stepsDay: st ? st.d : null, stepsPart: !!(st && st.steps_part && st.d !== ctx.today),
      sleep: sl ? sl.sleep_min : null, sleepDay: sl ? sl.d : null,
      inBed: !!(sl && sl.sleep_in_bed), push, old: hb.status === 'stale' || !((Date.now() - Date.parse(push)) / 3600000 < 36) };
  }

  /* плитка = кнопка: внизу строка-действие со словом («открыть площадки»), у открытой - «свернуть» */
  const ACT = { main: 'открыть список', today: 'открыть все дела', aud: 'открыть площадки', gym: 'открыть недели' };
  function tile(key, label, ind, num, line, state, numCls, act) {
    const a = act || ACT[key];
    return '<button class="p-tile p-st-' + state + '" type="button" data-p-tile="' + key + '" aria-expanded="false" aria-controls="p-drawer">' +
      '<span class="p-th"><span class="p-lbl">' + label + '</span>' + ind + '</span>' +
      '<span class="p-tn' + (numCls ? ' ' + numCls : '') + '">' + num + '</span>' +
      '<span class="p-tl">' + line + '</span>' +
      '<span class="p-ta" data-p-ta="' + esc(a) + '" data-p-tc="свернуть">' + esc(a) + '</span>' +
    '</button>';
  }

  function tiles(S, P, ctx) {
    const B = S.blocks || {};
    const att = S.attention || [];
    const reds = att.filter((a) => a.level === 'red').length, ambers = att.length - reds;
    const out = [];

    /* главное сейчас / автоматизации */
    const mc = B.machines || {}, md = mc.data || {};
    if (att.length) {
      /* крупное число = сигналы, и это сказано словом; красным только «срочно», «проверить» янтарём */
      const parts = [];
      if (reds) parts.push('<b class="p-red-t">' + reds + NB + 'срочно</b>');
      if (ambers) parts.push('<b class="p-amb">' + ambers + NB + 'проверить</b>');
      out.push(tile('main', 'Главное сейчас', lamp(reds ? 'red' : 'amber', reds ? 'есть срочное' : 'есть что проверить'),
        att.length + '<small>' + NB + plural(att.length, 'сигнал', 'сигнала', 'сигналов') + '</small>', parts.join(' · '),
        reds ? 'red' : 'amber', reds ? 'p-c-red' : 'p-c-amb', 'открыть сигналы'));
    } else if (mc.status === 'empty' || md.total == null || !md.counts) {
      out.push(tile('main', 'Главное сейчас', lamp('none', 'нет данных'), 'нет', 'автоматизации не подключены', 'none', 'p-c-mut'));
    } else {
      /* «32/32» без предмета не читается: предмет назван в строке, время проверки в конце */
      const c = md.counts || {}, ok = c.ok || 0;
      const what = plural(ok, 'автоматизация', 'автоматизации', 'автоматизаций') + ' в' + NB + 'порядке';
      const ln = mc.status === 'stale'
        ? what + '<span class="p-amb p-blk">данные с' + NB + hm(mc.at) + '</span>'
        : what + ' ·' + NB + hm(mc.at);
      out.push(tile('main', 'Главное сейчас', lamp(mc.status === 'stale' ? 'amber' : 'ok', mc.status === 'stale' ? 'данные старые' : 'всё в порядке'),
        ok + '<small>/' + md.total + '</small>', ln, mc.status === 'stale' ? 'amber' : 'ok'));
    }

    /* сегодня */
    const ag = ctx.ag;
    const cnt = '<span class="p-cnt">' + ag.done + '/' + ag.total + '</span>';
    if (!ag.total) {
      out.push(tile('today', 'Сегодня', cnt, '0', 'дел на сегодня нет', 'info'));
    } else if (ag.next) {
      const going = ag.next.s <= ctx.nowMin;
      out.push(tile('today', going ? 'Сейчас идёт' : 'Дальше', cnt, hhmm(ag.next.s),
        '<span class="p-clamp">' + esc(ag.next.title) + '</span>', 'info'));
    } else if (ag.done >= ag.total) {
      out.push(tile('today', 'Сегодня', cnt, ag.done + '<small>/' + ag.total + '</small>', 'всё сделано', 'ok'));
    } else {
      const rest = ag.total - ag.done;
      out.push(tile('today', 'Сегодня', cnt, ag.done + '<small>/' + ag.total + '</small>',
        rest + NB + plural(rest, 'дело', 'дела', 'дел') + ' не отмечено', 'amber'));
    }

    /* подписчики */
    const au = B.audience || {}, ad = au.data || {};
    if (au.status === 'empty' || ad.total == null) {
      out.push(tile('aud', 'Подписчики', lamp('none', 'нет данных'), 'нет', 'площадки не подключены', 'none', 'p-c-mut'));
    } else {
      const items = ad.items || [];
      const counted = items.filter((i) => i.value != null);
      const approx = counted.some((i) => !i.exact);              /* YouTube отдаёт округлённое: итог тоже «≈», как в ящике */
      const silent = counted.filter((i) => i.status === 'stale');
      const blockStale = au.status === 'stale';
      /* прирост только по свежим площадкам: молчащая шлёт старый прирост, в сумму его не берём */
      const withD = blockStale ? [] : counted.filter((i) => i.status !== 'stale' && i.d1 != null);
      let ln;
      if (withD.length) {
        const d1 = withD.reduce((s, i) => s + i.d1, 0);
        const apx = withD.some((i) => !i.exact);
        ln = '<b class="' + (d1 < 0 ? 'p-amb' : 'p-up') + '">' + (apx ? '≈' + NB : '') + delta(d1) + '</b> за' + NB + 'сутки' +
          (withD.length < counted.length ? ' по' + NB + withD.length + NB + plural(withD.length, 'площадке', 'площадкам', 'площадкам') : '');
      } else if (blockStale) {
        ln = 'прирост не считаем';
      } else {
        ln = 'прирост копится с' + NB + day(ad.since);
      }
      if (silent.length) ln += '<span class="p-amb p-blk">' + esc(silent.length > 2 ? silent.length + NB + plural(silent.length, 'площадка', 'площадки', 'площадок') : silent.map((i) => i.name).join(', ')) +
        NB + (silent.length > 1 ? 'молчат' : 'молчит') + '</span>';
      if (blockStale) ln += '<span class="p-amb p-blk">данные с' + NB + hm(au.at) + '</span>';
      const warn = silent.length || blockStale;
      /* справа сверху: сколько площадок в итоге (ВК без адреса не считается); зелёной лампы «всё сверено» нет */
      const ind = '<span class="p-cnt" aria-label="' + esc('в итоге ' + counted.length + ' из ' + items.length + ' площадок') + '">' +
        (warn ? lamp('amber', 'есть молчащие площадки') : '') + counted.length + NB + 'из' + NB + items.length + '</span>';
      out.push(tile('aud', 'Подписчики', ind,
        (approx ? '<small>≈' + NB + '</small>' : '') + f().num(ad.total), ln, warn ? 'amber' : 'ok', ad.total >= 1e6 ? 'p-long' : ''));
    }

    /* здоровье и зал: Иван просил видеть шаги за день и сон. Когда телефон их прислал, плитка про них,
       а зал остаётся точками вверху плитки и в подробностях; пока телефон молчит, плитка про зал */
    const gb = B.gym || {}, g = gb.data || {};
    const hs = healthNow(B, ctx);
    if (hs) {
      const gw = g.week && gb.status !== 'empty' && gymWeek(g, ctx.today).known ? gymWeek(g, ctx.today) : null;
      let pips = lamp(hs.old ? 'amber' : 'ok', hs.old ? 'данные давние' : 'данные свежие');
      if (gw) {
        pips = '<span class="p-pips" role="img" aria-label="' + esc('зал на этой неделе ' + gw.done + ' из ' + gw.plan) + '">';
        for (let i = 0; i < (gw.plan || 0); i++) pips += '<i' + (i < gw.done ? ' class="p-on"' : '') + '></i>';
        pips += '</span>';
      }
      const when = (d) => (d === ctx.today ? 'сегодня' : daysBetween(d, ctx.today) === 1 ? 'вчера' : day(d));
      let ln = hs.steps != null
        ? plural(hs.steps, 'шаг', 'шага', 'шагов') + ' ' + (hs.stepsDay === ctx.today ? 'за' + NB + 'сегодня' : esc(when(hs.stepsDay)) + (hs.stepsPart ? ', день неполный' : ''))
        : 'шагов в данных нет';
      ln += '<span class="p-blk">' + (hs.sleep != null
        ? (hs.inBed ? 'в постели ' : 'сон ') + (hs.sleepDay === ctx.today ? '' : esc(when(hs.sleepDay)) + ' ') + '<b>' + durS(hs.sleep) + '</b>'
        : 'сна в данных нет') + '</span>';
      if (hs.old) ln += '<span class="p-amb p-blk">телефон молчит' + (hs.push ? ' с' + NB + esc(day(hs.push)) : '') + '</span>';
      out.push(tile('gym', 'Здоровье и зал', pips, hs.steps != null ? f().num(hs.steps) : 'нет', ln, hs.old ? 'amber' : 'ok',
        hs.steps == null ? 'p-c-mut' : (hs.steps >= 100000 ? 'p-long' : ''), 'открыть подробности'));
    } else if (gb.status === 'empty' || !g.week) {
      out.push(tile('gym', 'Зал и здоровье', lamp('none', 'нет данных'), 'нет', 'трекер зала не подключён', 'none', 'p-c-mut'));
    } else if (!gymWeek(g, ctx.today).known) {
      out.push(tile('gym', 'Зал и здоровье', lamp('none', 'нет данных'), 'нет', 'трекер зала не прислал счёт недели', 'none', 'p-c-mut'));
    } else {
      const gw = gymWeek(g, ctx.today);
      const old = gb.status === 'stale';
      const st = old ? 'amber' : gymState(g, ctx.today);
      let pips = '<span class="p-pips" aria-hidden="true">';
      for (let i = 0; i < (gw.plan || 0); i++) pips += '<i' + (i < gw.done ? ' class="p-on"' : '') + '></i>';
      pips += '</span>';
      let ln = 'тренировок пока нет';
      if (g.last) {
        const ago = daysBetween(g.last, ctx.today);
        ln = 'последняя ' + day(g.last) + (ago >= 2 ? ', ' + ago + NB + plural(ago, 'день', 'дня', 'дней') + NB + 'назад' : ago === 1 ? ', вчера' : ', сегодня');
      }
      /* давний блок: трекер не ответил, цифры прошлые, и это сказано на плитке */
      if (old) ln += '<span class="p-blk">данные с' + NB + (String(gb.at || '').slice(0, 10) === ctx.today ? hm(gb.at) : day(gb.at)) + '</span>';
      out.push(tile('gym', 'Зал и здоровье', pips, gw.done + '<small>/' + gw.plan + '</small>',
        st === 'amber' ? '<span class="p-amb">' + ln + '</span>' : ln, st));
    }
    /* порядок на экране: главное, подписчики, затем дела дня и зал. Подписчики в первом ряду, чтобы прирост
       за сутки был виден без прокрутки на высоте настоящего телефона (вырез сверху, полоска снизу) */
    /* третий ряд (22.11): контент дня и вайб-кодинг, файл pult.work.js */
    /* заявки (22.11) широкой плиткой выше контента: это деньги; файл pult.leads.js */
    return '<div class="p-grid">' + [out[0], out[2], out[1], out[3], tileLeads(S), tileContent(S), tileVibe(S)].join('') + '</div>';
  }

  /* полоса «срочно»: первая красная строка поднимается над всем */
  function alarm(S) {
    const att = S.attention || [];
    const red = att.find((a) => a.level === 'red');
    if (!red) return '';
    const more = att.length - 1;
    return '<button class="p-alarm" type="button" data-p-tile="main" aria-controls="p-drawer">' +
      '<span class="p-lbl">Срочно' + (more ? '<em> · ещё ' + more + NB + plural(more, 'сигнал', 'сигнала', 'сигналов') + '</em>' : '') + '</span>' +
      '<span class="p-at">' + esc(glue(red.text)) + '</span><span class="p-go">Открыть</span></button>';
  }

  /* ---------- ящик: подробности выбранного прибора ---------- */
  const durS = (m) => (m >= 60 ? Math.floor(m / 60) + NB + 'ч' + (m % 60 ? ' ' + (m % 60) + NB + 'мин' : '') : m + NB + 'мин');
  /* то же для крупной цифры в окошке: единицы мельче, как «кг», чтобы «10 ч 45 мин» влезло в поле */
  const durH = (m) => (m >= 60 ? Math.floor(m / 60) + '<small>' + NB + 'ч</small> ' + (m % 60 ? (m % 60) + '<small>' + NB + 'мин</small>' : '') : m + '<small>' + NB + 'мин</small>');
  const STATE_WORD = { ok: 'в порядке', late: 'опаздывает', down: 'не работает', warn: 'ошибка в журнале' };
  const ST_LAMP = { ok: 'ok', late: 'amber', warn: 'amber', down: 'red' };

  function drawerToday(S, P, ctx) {
    const ag = ctx.ag;
    if (!ag.list.length) return '<p class="p-line">На сегодня в планере пусто</p>';
    const rows = ag.list.map((e) => {
      const nx = ag.next && e === ag.next;
      return '<div class="row ' + esc(e.kind || '') + (e.done ? ' done' : '') + (nx ? ' p-nx' : '') + '">' +
        '<span class="tm">' + hhmm(e.s) + '</span><span class="k"></span>' +
        '<span class="ttl">' + (nx ? '<span class="p-lbl p-acc">' + (e.s <= ctx.nowMin ? 'сейчас' : 'дальше') + '</span>' : '') +
          esc(e.title) + '<span class="sub">' + hhmm(e.s) + '-' + hhmm(e.e) + ' · ' + durS(e.e - e.s) + '</span></span></div>';
    }).join('');
    return '<p class="p-line">Сделано <b>' + ag.done + ' из ' + ag.total + '</b>' +
      (P.load ? ' · занято ' + durS(P.load) : '') + '</p><div class="agenda p-agenda">' + rows + '</div>';
  }

  function drawerMain(S, P, ctx) {
    const B = S.blocks || {};
    const mc = B.machines || {}, md = mc.data || {};
    const att = (S.attention || []).slice().sort((a, b) => (a.level === 'red' ? 0 : 1) - (b.level === 'red' ? 0 : 1));
    const noMach = mc.status === 'empty' || md.total == null || !md.counts;
    let h = '';
    if (att.length) {
      h += '<ul class="p-att">' + att.map((a) =>
        '<li class="p-' + (a.level === 'red' ? 'red' : 'amber') + '">' + lamp(a.level === 'red' ? 'red' : 'amber', a.level === 'red' ? 'срочно' : 'проверить') +
        '<span>' + esc(glue(a.text)) + '</span><em>' + (a.level === 'red' ? 'срочно' : 'проверить') + '</em></li>').join('') + '</ul>';
    } else if (!noMach) {
      h += '<p class="p-calm">' + lamp('ok', 'всё работает') + 'Всё работает, тревог нет. Проверено' + NB + hm(mc.at || S.updated) + '</p>';
    }
    if (noMach) return h + '<p class="p-line">Автоматизации ещё не подключены к пульту</p>';

    /* счётчики ресурсов */
    h += '<div class="p-meters">' + (md.meters || []).map((m) => {
      const v = typeof m.value === 'number' ? String(m.value).replace('.', ',') : esc(m.value);
      const bar = m.unit === '%' && typeof m.value === 'number'
        ? '<span class="p-meter"><i style="width:' + Math.min(100, m.value) + '%"></i></span>' : '';
      return '<div class="p-mt p-st-' + (ST_LAMP[m.state] || 'ok') + '">' +
        '<span class="p-th"><span class="p-lbl">' + esc(m.title) + '</span>' + lamp(ST_LAMP[m.state] || 'ok', m.state) + '</span>' +
        '<b>' + v + (m.unit ? '<small>' + NB + esc(m.unit) + '</small>' : '') + '</b>' + bar +
        (m.note ? '<span class="p-sub">' + esc(m.note) + '</span>' : '') + '</div>';
    }).join('') + '</div>';

    /* автоматизации по группам */
    const c = md.counts || {};
    h += '<p class="p-line p-sec">Автоматизации: <b>' + (c.ok || 0) + ' из ' + md.total + '</b> в порядке' +
      (mc.status === 'stale' ? ' <span class="p-amb">· данные с ' + hm(mc.at) + '</span>' : '') + '</p>';
    h += '<div class="p-groups">' + (md.groups || []).map((g, gi) => {
      const bad = g.items.filter((i) => i.state !== 'ok');
      const open = ctx.openGroups.has(gi);
      const worst = bad.some((i) => i.state === 'down') ? 'red' : bad.length ? 'amber' : 'ok';
      const sum = bad.length ? bad.length + NB + plural(bad.length, 'сбой', 'сбоя', 'сбоев') : 'все в порядке';
      const items = open ? '<ul class="p-items">' + g.items.map((i) =>
        '<li class="p-st-' + (ST_LAMP[i.state] || 'ok') + '">' + lamp(ST_LAMP[i.state] || 'ok', STATE_WORD[i.state] || i.state) +
        '<span class="p-it">' + esc(i.title) + (i.state !== 'ok' ? '<em>' + STATE_WORD[i.state] + (i.note ? ', ' + esc(i.note) : '') + '</em>' : '') + '</span>' +
        '<span class="p-age">' + (i.age_min != null ? age(i.age_min) + ' назад' : 'работает') + '</span></li>').join('') + '</ul>' : '';
      return '<div class="p-grp' + (open ? ' p-open' : '') + '">' +
        '<button class="p-gh" type="button" data-p-grp="' + gi + '" aria-expanded="' + open + '">' + lamp(worst, sum) +
        '<span class="p-gn">' + esc(g.name) + '</span><span class="p-gc">' + g.items.length + ' · ' + sum + '</span><span class="p-chev" aria-hidden="true"></span></button>' +
        items + '</div>';
    }).join('') + '</div>';
    return h;
  }

  /* стрелка прироста за сутки вплотную к числу: рост вверх зелёная, отписки вниз красная.
     Ноль, нет прироста или площадка молчит (прирост старый) = без стрелки */
  function trend(i) {
    if (i.status !== 'ok' || !i.d1) return '';
    const up = i.d1 > 0;
    return '<svg class="p-tr ' + (up ? 'p-tr-up' : 'p-tr-dn') + '" viewBox="0 0 12 14" width="12" height="14" role="img" aria-label="' +
      (up ? 'рост за сутки' : 'отписки за сутки') + '"><path d="' + (up ? 'M6 12.5V2M2 5.8L6 1.8l4 4' : 'M6 1.5V12M2 8.2l4 4 4-4') +
      '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }

  function drawerAud(S, P, ctx) {
    const au = (S.blocks || {}).audience || {}, ad = au.data || {};
    if (au.status === 'empty' || ad.total == null) return '<p class="p-line">Площадки ещё не подключены к пульту</p>';
    const items = ad.items || [];
    const counted = items.filter((i) => i.value != null);
    const approx = counted.some((i) => !i.exact);
    let h = '<p class="p-line">Всего <b>' + (approx ? '≈' + NB : '') + f().num(ad.total) + '</b> на ' + counted.length + ' ' +
      plural(counted.length, 'площадке', 'площадках', 'площадках') + ' из ' + items.length +
      (au.status === 'stale' ? ' <span class="p-amb">· данные с ' + hm(au.at) + '</span>' : '') + '</p>';
    h += '<ul class="p-aud">' + items.map((i) => {
      let val, meta;
      if (i.status !== 'off' && i.value == null) {
        val = '<span class="p-off">нет данных</span>';
        meta = '<span class="p-sub p-amb">площадка ещё ни разу не ответила' + (i.error ? ', ' + esc(i.error) : '') + '</span>';
      } else if (i.status === 'off') {
        val = '<span class="p-off">нет адреса</span>';
        meta = '<span class="p-sub">адрес не задан, площадка не считается</span>';
      } else {
        val = (i.exact ? '' : '≈' + NB) + f().num(i.value);
        const gr = i.d1 == null && i.d7 == null
          ? 'прирост копится с' + NB + day(ad.since)
          : [i.d1 != null ? '<b class="' + (i.d1 < 0 ? 'p-amb' : 'p-up') + '">' + delta(i.d1) + '</b> за' + NB + 'сутки' : '',
             i.d7 != null ? delta(i.d7) + ' за' + NB + 'неделю' : ''].filter(Boolean).join(' · ');
        const when = i.status === 'stale'
          ? '<span class="p-amb">молчит с' + NB + hm(i.at) + (i.error ? ', ' + esc(i.error) : '') + '</span>'
          : 'сверено' + NB + hm(i.at) + (i.exact ? '' : ', округлено');
        meta = '<span class="p-sub">' + gr + '</span><span class="p-sub">' + when + '</span>';
      }
      return '<li class="p-st-' + (i.status === 'stale' ? 'amber' : i.status === 'off' ? 'none' : 'ok') + '">' +
        '<span class="p-an"><b>' + esc(i.name) + '</b>' + meta + '</span>' +
        '<span class="p-av">' + (i.value != null ? trend(i) : '') + val + '</span></li>';
    }).join('') + '</ul>';
    return h;
  }

  function addDays(s, n) { const d = dateOf(s); d.setDate(d.getDate() + n); return ymd(d); }

  function drawerGym(S, P, ctx) {
    const B = S.blocks || {};
    const gb = B.gym || {}, g = gb.data || {};
    let h = '';
    if (gb.status === 'empty' || !g.week) {
      h += '<p class="p-line">Трекер зала ещё не подключён к пульту</p>';
    } else if (!gymWeek(g, ctx.today).known) {
      h += '<p class="p-line">Трекер зала не прислал счёт недели</p>';
    } else {
      const gw = gymWeek(g, ctx.today);
      const days = gw.days;
      let strip = '<div class="p-week" role="img" aria-label="' + esc('На этой неделе ' + gw.done + ' из ' + gw.plan) + '">';
      for (let i = 0; i < 7; i++) {
        const d = addDays(gw.start, i);
        const cls = (days.indexOf(d) >= 0 ? ' p-on' : '') + (d === ctx.today ? ' p-today' : '') + (d > ctx.today ? ' p-fut' : '');
        strip += '<span class="p-wd' + cls + '"><small>' + WD[i] + '</small><b>' + dateOf(d).getDate() + '</b></span>';
      }
      strip += '</div>';
      const st = gymState(g, ctx.today);
      h += '<p class="p-line">На этой неделе <b class="' + (st === 'amber' ? 'p-amb' : '') + '">' + gw.done + ' из ' + gw.plan + '</b>' +
        (g.last ? ' · последняя тренировка' + NB + day(g.last) : '') +
        (gb.status === 'stale' ? ' <span class="p-amb">· данные с ' + (String(gb.at || '').slice(0, 10) === ctx.today ? hm(gb.at) : day(gb.at)) + '</span>' : '') + '</p>' + strip;
      /* неделя из снимка уже прошла: она встаёт в ряд прошлых, а текущая начинается с нуля */
      const all = (g.weeks || []).concat(gw.cur ? [] : [{ start: g.week.start, done: g.week.done }]).slice(-4)
        .concat([{ start: gw.start, done: gw.done, cur: true }]);
      h += '<p class="p-line p-sec">Прошлые 4 недели, план ' + gw.plan + ' в неделю</p><div class="p-weeks">' + all.map((w) => {
        const wd = w.done || 0;
        const n = Math.max(gw.plan || 0, wd);
        let st2 = '';
        for (let i = n - 1; i >= 0; i--) st2 += '<i' + (i < wd ? ' class="p-on"' : '') + '></i>';
        return '<div class="p-wk' + (w.cur ? ' p-cur' : '') + '"><b>' + wd + '</b><span class="p-stack">' + st2 + '</span>' +
          '<span class="p-sub">' + (w.cur ? 'эта' : esc(day(w.start))) + '</span></div>';
      }).join('') + '</div>';
    }
    /* здоровье: шаги за день и сон (то, что Иван просил видеть), вес только если телефон его прислал */
    const hb = B.health || {}, hd = hb.data || {};
    const hdays = (hd.days || []).filter((d) => d && d.d && d.d <= ctx.today).slice(-7);
    let hh = '';
    if (hb.status === 'empty' || !hdays.length) {
      hh += '<p class="p-calm p-health">' + lamp('none', 'не подключено') + 'Шаги и сон: iPhone ещё не прислал данные</p>';
    } else {
      const back = hdays.slice().reverse();
      const stD = back.find((d) => d.steps != null), slD = back.find((d) => d.sleep_min != null), wDay = back.find((d) => d.weight != null);
      const when = (d) => (d === ctx.today ? 'сегодня' : daysBetween(d, ctx.today) === 1 ? 'вчера' : day(d));
      const steps = hdays.map((d) => d.steps).filter((v) => v != null);
      const mx = Math.max.apply(null, steps.concat([1]));
      const bars = '<svg class="p-mini" viewBox="0 0 70 24" preserveAspectRatio="none" aria-hidden="true">' + hdays.map((d, i) =>
        d.steps == null ? '' : '<rect x="' + (i * 10 + 1) + '" y="' + (24 - d.steps / mx * 22).toFixed(1) + '" width="8" height="' + (d.steps / mx * 22).toFixed(1) + '"' +
          (stD && d.d === stD.d ? ' class="p-on"' : '') + '/>').join('') + '</svg>';
      const push = hd.last_push || '';
      const old = hb.status === 'stale' || !((Date.now() - Date.parse(push)) / 3600000 < 36);
      hh += '<div class="p-hgrid' + (wDay ? '' : ' p-two') + '">' +
        '<div class="p-mt"><span class="p-lbl">Шаги</span><b>' + (stD ? f().num(stD.steps) : 'нет') + '</b>' + bars +
          '<span class="p-sub">' + (stD ? esc(when(stD.d)) + (stD.d === ctx.today ? ', день ещё идёт' : stD.steps_part ? ', день неполный' : '') : 'в данных нет') + '</span></div>' +
        '<div class="p-mt"><span class="p-lbl">' + (slD && slD.sleep_in_bed ? 'В постели' : 'Сон') + '</span><b>' + (slD ? durH(slD.sleep_min) : 'нет') + '</b>' +
          '<span class="p-sub">' + (slD ? 'ночь на ' + esc(day(slD.d)) + (slD.sleep_in_bed ? ', сна в данных нет' : '') : 'в данных нет') + '</span></div>' +
        (wDay ? '<div class="p-mt"><span class="p-lbl">Вес</span><b>' + String(wDay.weight).replace('.', ',') + '<small>' + NB + 'кг</small></b>' +
          '<span class="p-sub">' + esc(day(wDay.d)) + '</span></div>' : '') +
      '</div><p class="p-line p-foot">' + (old ? '<span class="p-amb">телефон давно не присылал данные</span> · ' : '') +
        'прислано с iPhone ' + (push ? (push.slice(0, 10) === ctx.today ? hm(push) : esc(day(push)) + ' ' + hm(push)) : 'неизвестно когда') + '</p>';
    }
    /* телефон прислал шаги или сон: они идут первыми (плитка теперь про них), зал ниже под своим заголовком */
    return hb.status !== 'empty' && hdays.length ? hh + '<p class="p-line p-sec">Зал</p>' + h : h + hh;
  }

  function drawerMoney(S, P, ctx) {
    const mb = (S.blocks || {}).money || {}, m = mb.data || {};
    if (mb.status === 'empty' || !m.month) return '<p class="p-line">Нет данных о деньгах</p>';
    const total = m.month.sum || 0;
    const rows = (m.by || []).slice().sort((a, b) => b.month - a.month);
    const nz = rows.filter((r) => r.month > 0 || !r.ok), zero = rows.filter((r) => !(r.month > 0) && r.ok);
    const mon = MON_NOM[dateOf(m.day).getMonth()];
    let h = '<ul class="p-src">' + nz.map((r) => {
      if (r.month == null) {                       /* ни разу не ответил: суммы нет, и это не ноль */
        return '<li class="p-st-amber"><span class="p-sr"><span class="p-sn">' + esc(r.name) + '</span><b class="p-nd">нет данных</b></span>' +
          '<span class="p-sub p-amb">источник ещё ни разу не ответил</span></li>';
      }
      const share = total ? r.month / total * 100 : 0;
      const nWord = r.id === 'manual' ? plural(r.n_month, 'запись', 'записи', 'записей') : plural(r.n_month, 'оплата', 'оплаты', 'оплат');
      const bits = r.n_month != null ? [r.n_month + NB + nWord] : [];
      if (r.today) bits.push('сегодня ' + f().money(r.today));
      if (r.id === 'manual' && m.unconfirmed) bits.push('<span class="p-amb">не сверено ' + f().money(m.unconfirmed) + '</span>');
      return '<li' + (r.ok ? '' : ' class="p-st-amber"') + '>' +
        '<span class="p-sr"><span class="p-sn">' + esc(r.name) + '</span><b>' + f().money(r.month) + '</b></span>' +
        '<span class="p-sbar"><i style="width:' + Math.max(share, r.month ? 1.5 : 0).toFixed(1) + '%"></i><em>' + Math.round(share) + '%</em></span>' +
        '<span class="p-sub">' + bits.join(' · ') + '</span>' +
        (r.ok ? '' : '<span class="p-sub p-amb">не ответил в этот прогон, сумма с прошлой сверки</span>') + '</li>';
    }).join('') + '</ul>';
    if (zero.length) h += '<p class="p-line p-zero">Без оплат в ' + (mon === 'май' ? 'мае' : mon.replace(/ь$/, 'е').replace(/т$/, 'те')) + ': ' + esc(zero.map((r) => r.name).join(', ')) + '</p>';

    /* ряд за 30 дней: столбики по дням, пунктир = нужно в день */
    const d30 = m.days30 || [];
    if (d30.length) {
      const need = (m.pace || {}).need_per_day || 0;
      const mx = Math.max.apply(null, d30.map((d) => d.sum || 0).concat([need, 1])) * 1.08;
      const n = d30.length, bw = 100 / n;
      const bars = d30.map((d, i) => d.sum > 0
        ? '<rect data-p-i="' + i + '" x="' + (i * bw + 0.35).toFixed(2) + '" y="' + (100 - d.sum / mx * 100).toFixed(2) + '" width="' + (bw - 0.7).toFixed(2) + '" height="' + (d.sum / mx * 100).toFixed(2) + '"' +
          (i === n - 1 ? ' class="p-now"' : '') + '/>' : '').join('');
      const best = d30.reduce((a, d) => ((d.sum || 0) > (a.sum || 0) ? d : a), d30[0]);
      ctx.d30 = d30;
      ctx.d30def = '30 дней: <b>' + f().money(m.d30 ? m.d30.sum : d30.reduce((s, d) => s + (d.sum || 0), 0)) + '</b> · лучший день ' + esc(day(best.d)) + ', ' + f().money(best.sum);
      const ny = need ? (100 - need / mx * 100) : null;
      h += '<p class="p-line p-sec">Каждый день за 30 дней</p>' +
        '<p class="p-rd" id="p-rd" aria-live="polite">' + ctx.d30def + '</p>' +
        '<div class="p-chart" id="p-chart" role="img" aria-label="' + esc('Деньги по дням за 30 дней, ' + ctx.d30def.replace(/<[^>]+>/g, '')) + '">' +
          '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">' + bars + '</svg>' +
          (ny != null ? '<span class="p-ref" style="top:' + ny.toFixed(2) + '%"><em>нужно в день ' + f().money(need) + '</em></span>' : '') +
        '</div>' +
        '<div class="p-xax"><span>' + esc(day(d30[0].d)) + '</span><span>' + esc(day(d30[Math.floor(n / 2)].d)) + '</span><span>' + esc(day(d30[n - 1].d)) + '</span></div>';
    }
    h += '<p class="p-line p-foot">День считается по твоему времени: сегодня ' + esc(day(m.day)) +
      (mb.status === 'stale' ? ' <span class="p-amb">· цифры с ' + hm(mb.at) + '</span>' : '') + '</p>';
    return h;
  }

  const TITLES = { main: 'Главное и автоматизации', today: 'Дела на сегодня', aud: 'Подписчики по площадкам', gym: 'Здоровье и зал', money: 'Деньги: состав и 30 дней' };
  const DRAW = { main: drawerMain, today: drawerToday, aud: drawerAud, gym: drawerGym, money: drawerMoney };

  /* ---------- сборка и поведение ---------- */
  function paintDrawer(root) {
    const st = root.__pA;
    const dr = root.querySelector('#p-drawer');
    if (!st.sel) { dr.innerHTML = ''; dr.hidden = true; }
    else {
      dr.hidden = false;
      dr.setAttribute('data-p-open', st.sel);
      dr.innerHTML = '<div class="p-dh"><h3 class="p-dt">' + TITLES[st.sel] + '</h3>' +
        '<button class="p-close" type="button" data-p-close="1">Свернуть</button></div>' +
        DRAW[st.sel](st.S, st.P, st.ctx);
      bindChart(root);
    }
    root.querySelectorAll('[data-p-tile]').forEach((b) => {
      const on = b.getAttribute('data-p-tile') === st.sel;
      if (!b.classList.contains('p-alarm')) b.classList.toggle('p-sel', on);
      b.setAttribute('aria-expanded', String(on));
      /* слово-действие следует за состоянием: «открыть площадки» / «свернуть» */
      const ta = b.querySelector('.p-ta');
      if (ta) { ta.textContent = ta.getAttribute(on ? 'data-p-tc' : 'data-p-ta'); ta.classList.toggle('p-shut', on); }
    });
  }

  /* ведёшь пальцем по столбикам - сверху показание дня */
  function bindChart(root) {
    const ch = root.querySelector('#p-chart'), rd = root.querySelector('#p-rd');
    if (!ch || !rd) return;
    const ctx = root.__pA.ctx;
    let timer = 0;
    const show = (ev) => {
      clearTimeout(timer);
      const r = ch.getBoundingClientRect();
      const i = Math.max(0, Math.min(ctx.d30.length - 1, Math.floor((ev.clientX - r.left) / r.width * ctx.d30.length)));
      const d = ctx.d30[i];
      rd.innerHTML = esc(day(d.d)) + ': <b>' + (d.sum ? f().money(d.sum) : 'оплат нет') + '</b>';
      ch.querySelectorAll('rect').forEach((x) => x.classList.toggle('p-hov', x.getAttribute('data-p-i') === String(i)));
      ch.style.setProperty('--p-x', ((i + 0.5) / ctx.d30.length * 100) + '%');
      ch.classList.add('p-scrub');
    };
    const reset = () => { rd.innerHTML = ctx.d30def; ch.classList.remove('p-scrub'); ch.querySelectorAll('.p-hov').forEach((x) => x.classList.remove('p-hov')); };
    ch.addEventListener('pointerdown', show);
    ch.addEventListener('pointermove', (ev) => { if (ev.pointerType === 'mouse' || ev.buttons) show(ev); });
    /* палец: браузер шлёт pointerleave сразу после отрыва, поэтому показание дня держим по таймеру; мышь: сброс при уходе */
    const later = () => { clearTimeout(timer); timer = setTimeout(reset, 2500); };
    ch.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') reset(); });
    ch.addEventListener('pointerup', (ev) => { if (ev.pointerType !== 'mouse') later(); });
    ch.addEventListener('pointercancel', later);
  }

  function reveal(root) {
    const dr = root.querySelector('#p-drawer');
    if (!dr || dr.hidden) return;
    const r = dr.getBoundingClientRect();
    const want = innerHeight * 0.42;
    if (r.top > want) window.scrollTo({ top: scrollY + r.top - want, behavior: 'smooth' });
  }

  function bind(root) {
    if (root.__pBound) return;
    root.__pBound = true;
    root.addEventListener('click', (ev) => {
      const t = ev.target.closest('[data-p-tile],[data-p-close],[data-p-grp],[data-p-income]');
      if (!t || !root.contains(t)) return;
      const st = root.__pA;
      if (t.hasAttribute('data-p-tile')) {
        const k = t.getAttribute('data-p-tile');
        st.sel = st.sel === k && !t.classList.contains('p-alarm') ? null : k;
        paintDrawer(root);
        reveal(root);
      } else if (t.hasAttribute('data-p-close')) {
        const was = root.querySelector('[data-p-tile="' + st.sel + '"]:not(.p-alarm)');
        st.sel = null; paintDrawer(root);
        if (was) was.focus({ preventScroll: true });
      } else if (t.hasAttribute('data-p-grp')) {
        const gi = +t.getAttribute('data-p-grp');
        if (st.ctx.openGroups.has(gi)) st.ctx.openGroups.delete(gi); else st.ctx.openGroups.add(gi);
        paintDrawer(root);
        const b = root.querySelector('[data-p-grp="' + gi + '"]'); if (b) b.focus({ preventScroll: true });
      } else if (t.hasAttribute('data-p-income')) openIncome();
    });
  }


  /* ---------- контент и вайб-кодинг (22.11.2026): плитки третьего ряда и их ящики ----------
     Контент (слово Ивана 22.11): без времени слотов, по плашке на площадку «вышло из нормы» за день по времени Ивана.
     done = null: снаружи не видно (пробные рилсы) или площадка не подключена (ВК до Postmypost), это не ноль */
  const PL_NAME = { ig: 'Instagram', tg: 'Telegram', vk: 'ВК', yt: 'YouTube', tt: 'ТикТок' };

  function cSum(items) {
    const seen = items.filter((i) => i.done != null);
    return { done: seen.reduce((s, i) => s + Math.min(i.done, i.count), 0), total: seen.reduce((s, i) => s + i.count, 0), n: seen.length };
  }

  function tileContent(S) {
    const cb = (S.blocks || {}).content || {}, c = cb.data || {};
    if (cb.status === 'empty' || !c.platforms) {
      return tile('cnt', 'Контент', lamp('none', 'нет данных'), 'нет', 'план выкладки не подключён', 'none', 'p-c-mut', 'открыть площадки');
    }
    const pls = c.platforms, all = [].concat.apply([], pls.map((p) => p.items));
    const by = (id) => (pls.find((p) => p.id === id) || { items: [] }).items;
    const ig = cSum(by('ig')), tg = cSum(by('tg'));
    const video = cSum([].concat(by('vk'), by('yt'), by('tt')));
    const hidden = all.filter((i) => i.done == null).reduce((n, i) => n + i.count, 0);
    const warn = cb.status === 'stale' || pls.some((p) => p.state === 'stale');
    let ln = ig.n ? 'Instagram <b>' + ig.done + '/' + ig.total + '</b>' : '';
    const rest = [tg.n ? 'пост ' + tg.done + '/' + tg.total : '', video.n ? 'видео ' + video.done + '/' + video.total : ''].filter(Boolean).join(' · ');
    if (rest) ln += (ln ? '<span class="p-blk">' : '') + rest + (ln ? '</span>' : '');
    if (hidden) ln += '<span class="p-blk">ещё ' + hidden + NB + 'не видно снаружи</span>';
    if (cb.status === 'stale') ln += '<span class="p-amb p-blk">данные с' + NB + hm(cb.at) + '</span>';
    return tile('cnt', 'Контент', lamp(warn ? 'amber' : 'ok', warn ? 'площадка молчит' : 'проверено'),
      (c.done || 0) + '<small>/' + (c.total || 0) + '</small>', ln, warn ? 'amber' : 'ok', '', 'открыть площадки');
  }

  function platCard(pl) {
    const head = pl.state === 'off' ? '<span class="p-pm">не проверяется</span>'
      : pl.state === 'stale' ? '<span class="p-pm p-amb">молчит' + (pl.at ? ' с' + NB + hm(pl.at) : '') + '</span>'
        : '<span class="p-pm">' + (pl.at ? 'проверено ' + hm(pl.at) : 'ещё не проверялась') + '</span>';
    const rows = pl.items.map((i) => {
      const seen = i.done != null, w = seen && i.count ? Math.min(100, i.done / i.count * 100) : 0;
      return '<div class="p-pi' + (seen ? (i.done >= i.count ? ' p-full' : '') : ' p-hid') + '"><span class="p-pn">' + esc(i.name) + '</span>' +
        '<span class="p-pb"><i style="width:' + w.toFixed(1) + '%"></i></span>' +
        '<span class="p-pc">' + (seen ? '<b>' + i.done + '</b> из ' + i.count + (i.extra ? ' <em>+' + i.extra + '</em>' : '') : 'не видно · план ' + i.count) + '</span></div>';
    }).join('');
    const why = [...new Set(pl.items.map((i) => i.why).filter(Boolean))];
    return '<div class="p-plat p-st-' + (pl.state === 'stale' ? 'amber' : pl.state === 'off' ? 'none' : 'ok') + '">' +
      '<div class="p-ph"><b>' + esc(PL_NAME[pl.id] || pl.name) + '</b>' + head + '</div>' + rows +
      (why.length ? '<p class="p-pw">' + esc(why.join('; ')) + '</p>' : '') + (pl.state === 'stale' && pl.error ? '<p class="p-pw p-amb">' + esc(pl.error) + '</p>' : '') + '</div>';
  }

  function drawerContent(S) {
    const cb = (S.blocks || {}).content || {}, c = cb.data || {};
    if (cb.status === 'empty' || !c.platforms) return '<p class="p-line">План выкладки ещё не подключён к пульту</p>';
    let h = '<p class="p-line">Вышло <b>' + (c.done || 0) + ' из ' + (c.total || 0) + '</b>, что Пульт видит сам · план дня ' + (c.plan || 0) +
      (cb.status === 'stale' ? ' <span class="p-amb">· данные с ' + hm(cb.at) + '</span>' : '') + '</p>';
    h += '<div class="p-plats">' + c.platforms.map(platCard).join('') + '</div>';
    const wk = c.week || [];
    if (wk.length) {
      h += '<p class="p-line p-sec">Последние 7 дней</p><div class="p-cweek">' + wk.map((d) => {
        const p = d.done == null || !d.total ? 0 : Math.round(d.done / d.total * 100);
        return '<div class="p-cw' + (d.d === c.day ? ' p-cur' : '') + (d.done == null ? ' p-nod' : '') + '"><b>' + (d.done == null ? '·' : d.done) + '</b>' +
          '<span class="p-cbar"><i style="height:' + p + '%"></i></span><span class="p-sub">' + WD[(dateOf(d.d).getDay() + 6) % 7] + '</span></div>';
      }).join('') + '</div>';
      if (wk.some((d) => d.done == null)) h += '<p class="p-line p-foot">Счёт идёт с ' + esc(day(c.since)) + ': раньше этого дня полного счёта нет</p>';
    }
    return h + '<p class="p-line p-foot">Отмечается само по мере выхода: канал и YouTube каждые 15 минут, ТикТок раз в час по числу видео в профиле, ' +
      'Instagram платный, раз в 2 часа с 16:00 до 04:00, ночью раз в 6 часов. Норму на день меняешь словом Claude</p>';
  }

  /* ---------- вайб-кодинг ---------- */
  const pctTxt = (p) => (p.pct == null ? 'без пунктов' : p.done + ' из ' + p.total);

  function tileVibe(S) {
    const vb = (S.blocks || {}).vibe || {}, v = vb.data || {};
    if (vb.status === 'empty' || !v.today) {
      return tile('vibe', 'Вайб-кодинг', lamp('none', 'нет данных'), 'нет', 'планы не подключены', 'none', 'p-c-mut', 'открыть проекты');
    }
    const t = v.today, top = (t.items || [])[0], n = (v.counts || {}).active || 0;
    const ind = vb.status === 'stale' ? lamp('amber', 'данные старые') : '';
    let ln = top ? '<span class="p-clamp">' + esc(top.title) + (top.pct != null ? ' · <b>' + top.pct + '%</b>' : '') + '</span>' : 'сегодня правок не было';
    ln += '<span class="p-blk">в работе ' + n + NB + plural(n, 'проект', 'проекта', 'проектов') + '</span>';
    if (vb.status === 'stale') ln += '<span class="p-amb p-blk">данные с' + NB + hm(vb.at) + '</span>';
    return tile('vibe', 'Вайб-кодинг', ind, t.min ? durH(t.min) : '0<small>' + NB + 'мин</small>', ln,
      vb.status === 'stale' ? 'amber' : 'info', t.min >= 600 ? 'p-long p-dur' : 'p-dur', 'открыть проекты');
  }

  function projRow(p, meta) {
    const w = p.pct == null ? 0 : Math.max(p.pct, p.pct ? 1.5 : 0);
    return '<li><span class="p-sr"><span class="p-sn">' + esc(p.title) + '</span><b>' + (p.pct == null ? '<span class="p-nd">без пунктов</span>' : p.pct + '%') + '</b></span>' +
      '<span class="p-sbar"><i style="width:' + w + '%"></i><em>' + esc(pctTxt(p)) + '</em></span>' +
      '<span class="p-sub">' + meta + '</span>' + (p.next ? '<span class="p-sub p-nxt">дальше: ' + esc(p.next) + '</span>' : '') + '</li>';
  }

  function drawerVibe(S) {
    const vb = (S.blocks || {}).vibe || {}, v = vb.data || {};
    if (vb.status === 'empty' || !v.today) return '<p class="p-line">Планы и время ещё не подключены к пульту</p>';
    const t = v.today, cn = v.counts || {};
    let h = '<p class="p-line">Сегодня <b>' + durS(t.min || 0) + '</b>, из них по планам ' + durS(t.plan_min || 0) +
      ' · всего в Claude ' + durS(t.all_min || 0) + (vb.status === 'stale' ? ' <span class="p-amb">· данные с ' + hm(vb.at) + '</span>' : '') + '</p>';
    if ((t.items || []).length) {
      h += '<p class="p-line p-sec">Сегодня по проектам</p><ul class="p-src p-proj">' + t.items.map((p) => projRow(p,
        (p.min_today ? durS(p.min_today) + ' сегодня' : 'сегодня без времени') + (p.closed_today ? ' · закрыто пунктов: ' + p.closed_today : ''))).join('') + '</ul>';
    }
    if ((t.free || []).length) {
      h += '<p class="p-line p-sec">Правки без плана</p><ul class="p-wait">' + t.free.map((x) =>
        '<li><span>' + esc(x.title) + '</span><b>' + durS(x.min) + '</b></li>').join('') + '</ul>';
    }
    const d14 = v.days14 || [];
    if (d14.length) {
      const mx = Math.max.apply(null, d14.map((d) => d.min).concat([60]));
      const bw = 100 / d14.length;
      const sum7 = d14.slice(-7).reduce((s, d) => s + d.min, 0);
      h += '<p class="p-line p-sec">14 дней · за неделю ' + durS(sum7) + '</p><div class="p-chart p-vchart" role="img" aria-label="' +
        esc('Вайб-кодинг по дням за 14 дней, за неделю ' + durS(sum7).split(NB).join(' ')) + '"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">' +
        d14.map((d, i) => d.min ? '<rect x="' + (i * bw + 0.8).toFixed(2) + '" y="' + (100 - d.min / mx * 100).toFixed(2) + '" width="' + (bw - 1.6).toFixed(2) +
          '" height="' + (d.min / mx * 100).toFixed(2) + '"' + (i === d14.length - 1 ? ' class="p-now"' : '') + '/>' : '').join('') + '</svg></div>' +
        '<div class="p-xax"><span>' + esc(day(d14[0].d)) + '</span><span>' + esc(day(d14[7].d)) + '</span><span>' + esc(day(d14[d14.length - 1].d)) + '</span></div>';
    }
    if ((v.active || []).length) {
      h += '<p class="p-line p-sec">В работе · ' + (cn.active || v.active.length) + '</p><ul class="p-src p-proj">' + v.active.map((p) => projRow(p,
        (p.min7 ? 'за 7 дней ' + durS(p.min7) : 'за 7 дней без времени') + ' · движение ' + esc(day(p.last)))).join('') + '</ul>';
    }
    if ((v.waiting || []).length) {
      h += '<p class="p-line p-sec">Ждут в планах · ' + (cn.waiting || v.waiting.length) + '</p><ul class="p-wait">' + v.waiting.map((p) =>
        '<li><span>' + esc(p.title) + '<small>не трогали с ' + esc(day(p.last)) + '</small></span><b>' + (p.pct == null ? '-' : p.pct + '%') + '</b></li>').join('') + '</ul>';
    }
    if ((v.done || []).length) h += '<p class="p-line p-sec">Готово за 2 недели</p><p class="p-line">' + esc(v.done.map((p) => p.title).join(' · ')) + '</p>';
    return h + '<p class="p-line p-foot">Проект = файл плана в IvanOS/plans, процент = закрытые пункты. Время считается по сессиям Claude рядом с правками файлов, ' +
      'два окна сразу идут один раз</p>';
  }

  TITLES.cnt = 'Контент на сегодня';
  TITLES.vibe = 'Вайб-кодинг';
  DRAW.cnt = drawerContent;
  DRAW.vibe = drawerVibe;

  /* ---------- заявки (22.11.2026): широкая плитка третьим рядом и её ящик ----------
     Блок leads снимка (CONTRACT.md): пришло, обработано, ждут ответа, молчат, дожать. Пульт никому не пишет,
     ссылка в строке открывает диалог в Telegram или директе */
  const L_CH = { tg: 'Telegram', ig: 'директ' };
  const L_CAT = { lead: 'лид', student: 'ученик', personal: 'личное', customer: 'клиент', other: 'другое', closure: 'закрыто', new: 'новый', spam: 'спам' };
  const daysW = (n) => n + NB + plural(n, 'день', 'дня', 'дней');
  /* «сегодня 14:05», «вчера 22:10», «20 ноя» */
  function whenS(iso, today) {
    if (!iso) return 'давно в очереди';
    const d = iso.slice(0, 10);
    if (d === today) return 'с ' + hm(iso);
    return daysBetween(d, today) === 1 ? 'со вчера ' + hm(iso) : 'с ' + day(d);
  }

  function tileLeads(S) {
    const lb = (S.blocks || {}).leads || {}, l = lb.data || {};
    const key = 'leads', act = 'открыть заявки';
    if (lb.status === 'empty' || !l.tg) return tile(key, 'Заявки', lamp('none', 'нет данных'), 'нет', 'журналы ответчиков не подключены', 'none', 'p-c-mut', act);
    const c = l.counts || {}, tg = l.tg || {}, ig = l.ig || {};
    const came = (tg.today || 0) + (ig.today || 0);
    const old = lb.status === 'stale';
    const warn = (c.waiting || 0) > 0 || old;
    const cell = (n, lbl, sub, cls) => '<span class="p-lc' + (cls ? ' ' + cls : '') + '"><b>' + n + '</b><span class="p-ll">' + lbl + '</span><span class="p-ls">' + sub + '</span></span>';
    return '<button class="p-tile p-wide p-st-' + (warn ? 'amber' : 'ok') + '" type="button" data-p-tile="' + key + '" aria-expanded="false" aria-controls="p-drawer">' +
      '<span class="p-th"><span class="p-lbl">Заявки</span>' + lamp(warn ? 'amber' : 'ok', warn ? 'есть ждущие ответа' : 'все отвечены') + '</span>' +
      '<span class="p-lcells">' +
        cell(came, 'написали', 'TG ' + (tg.today || 0) + ' · директ ' + (ig.today || 0)) +
        cell(c.waiting || 0, 'ждут ответа', c.waiting ? 'от тебя' : 'никто', c.waiting ? 'p-c-amb' : '') +
        cell(c.push || 0, 'дожать', 'молчат ' + (c.silent || 0)) +
      '</span>' + (old ? '<span class="p-tl p-amb">данные с' + NB + hm(lb.at) + '</span>' : '') +
      '<span class="p-ta" data-p-ta="' + act + '" data-p-tc="свернуть">' + act + '</span></button>';
  }

  function personRow(p, today, right) {
    const tagCh = '<span class="p-lt">' + esc(L_CH[p.ch] || p.ch) + '</span>';
    const inner = '<span class="p-lp"><b>' + esc(p.name) + '</b>' + tagCh + (p.user ? '<small>@' + esc(p.user) + '</small>' : '') + '</span>' +
      '<span class="p-lr">' + right + '</span>' + (p.what ? '<span class="p-sub">' + esc(p.what) + '</span>' : '');
    return p.link ? '<li><a class="p-lrow" href="' + esc(p.link) + '" target="_blank" rel="noopener">' + inner + '</a></li>'
      : '<li><span class="p-lrow">' + inner + '</span></li>';
  }

  function chLine(name, s) {
    const a = s.acts || {}, cats = s.cats || {};
    const ca = Object.keys(cats).sort((x, y) => cats[y] - cats[x]).map((k) => (L_CAT[k] || k) + ' ' + cats[k]).join(', ');
    return '<li><span class="p-sr"><span class="p-sn">' + name + '</span><b>' + (s.today || 0) + '<small>' + NB + plural(s.today || 0, 'человек', 'человека', 'человек') + '</small></b></span>' +
      '<span class="p-sub">обращений ' + (s.msgs || 0) + ': ответчик ответил ' + (a.reply || 0) + ', передано тебе ' + (a.escalate || 0) + ', ответ не нужен ' + (a.skip || 0) + '</span>' +
      (ca ? '<span class="p-sub">кто: ' + esc(ca) + '</span>' : '') + '<span class="p-sub">за 7 дней ' + (s.d7 || 0) + NB + plural(s.d7 || 0, 'человек', 'человека', 'человек') + '</span></li>';
  }

  function drawerLeads(S) {
    const lb = (S.blocks || {}).leads || {}, l = lb.data || {};
    if (lb.status === 'empty' || !l.tg) return '<p class="p-line">Журналы ответчиков ещё не подключены к пульту</p>';
    const c = l.counts || {}, today = l.day, sc = l.scan || {};
    const ref = String(S.updated || '').slice(0, 10) || today;       /* «с 00:44» считаем от даты снимка по времени Ивана */
    let h = '<p class="p-line">Сегодня написали <b>' + ((l.tg.today || 0) + (l.ig.today || 0)) + '</b>: Telegram ' + (l.tg.today || 0) + ', директ ' + (l.ig.today || 0) +
      (lb.status === 'stale' ? ' <span class="p-amb">· данные с ' + hm(lb.at) + '</span>' : '') + '</p>';
    h += '<ul class="p-src p-lch">' + chLine('Telegram', l.tg) + chLine('Директ', l.ig) + '</ul>';
    const dd = (l.tg.days || []).map((d, i) => ({ d: d.d, tg: d.n, ig: ((l.ig.days || [])[i] || {}).n || 0 }));
    if (dd.length) {
      const mx = Math.max.apply(null, dd.map((d) => d.tg + d.ig).concat([1]));
      h += '<div class="p-cweek p-lweek">' + dd.map((d) => '<div class="p-cw' + (d.d === today ? ' p-cur' : '') + '"><b>' + (d.tg + d.ig) + '</b>' +
        '<span class="p-cbar"><i class="p-ig" style="height:' + Math.round((d.tg + d.ig) / mx * 100) + '%"></i><i style="height:' + Math.round(d.tg / mx * 100) + '%"></i></span>' +
        '<span class="p-sub">' + WD[(dateOf(d.d).getDay() + 6) % 7] + '</span></div>').join('') + '</div>' +
        '<p class="p-line p-foot"><i class="p-key"></i>Telegram <i class="p-key p-ig"></i>директ, людей за день</p>';
    }
    const w = l.waiting || [];
    h += '<p class="p-line p-sec">Ждут ответа · ' + (c.waiting || 0) + '</p>';
    h += w.length ? '<ul class="p-lpl">' + w.map((p) => personRow(p, ref, '<em class="p-amb">' + esc(p.why) + '</em><small>' + esc(whenS(p.since, ref)) + '</small>')).join('') + '</ul>'
      : '<p class="p-line">Никто не ждёт</p>';
    if (c.personal_wait) h += '<p class="p-line p-foot">Ещё ' + c.personal_wait + ' в личных переписках, в список не включены</p>';
    const pu = l.push || [];
    h += '<p class="p-line p-sec">Дожать · ' + (c.push || 0) + '</p><p class="p-line p-foot">Получили цены и молчат от 2 до 21 дня. Пульт никому не пишет: пишешь сам или говоришь Claude, кого дожать</p>';
    if (pu.length) h += '<ul class="p-lpl">' + pu.map((p) => personRow(p, ref, '<em>молчит ' + daysW(p.days) + '</em>')).join('') + '</ul>';
    if ((c.push || 0) > pu.length) h += '<p class="p-line p-foot">Показаны ' + pu.length + ' самых свежих из ' + c.push + '</p>';
    const si = (l.silent || []).filter((p) => !pu.some((q) => q.link === p.link)).slice(0, 15);
    if (si.length) {
      h += '<p class="p-line p-sec">Молчат после ответа · ' + (c.silent || 0) + '</p><ul class="p-wait">' + si.map((p) =>
        '<li><span>' + esc(p.name) + '<small>' + (p.priced ? 'цены получил' : 'цены не получал') + (p.user ? ' · @' + esc(p.user) : '') + '</small></span><b>' + daysW(p.days) + '</b></li>').join('') + '</ul>';
    }
    return h + '<p class="p-line p-foot">' + (sc.fresh ? 'Переписка Telegram сверена в ' + hm(sc.at) : '<span class="p-amb">Переписка Telegram не сверена' +
      (sc.at ? ' с ' + hm(sc.at) : '') + ': «ждут» и «молчат» по журналу ответчика</span>') +
      '. Директ по журналу ответчика: твой ответ руками в директе Пульт не видит</p>';
  }

  TITLES.leads = 'Заявки';
  DRAW.leads = drawerLeads;
  /* ---------- отрисовка вида: состояние ящика переживает перерисовку ---------- */
  const UI = { touched: false, sel: null, groups: null, sig: '' };

  function paint(root, S, P) {
    const ctx = { today: todayYmd(P), nowMin: nowMinutes(P, S), openGroups: new Set() };
    ctx.ag = agenda(P, ctx.nowMin);
    const md = (((S.blocks || {}).machines || {}).data) || {};
    if (UI.touched && UI.groups) UI.groups.forEach((i) => ctx.openGroups.add(i));
    else (md.groups || []).forEach((g, i) => { if (g.items.some((it) => it.state !== 'ok')) ctx.openGroups.add(i); });
    const att = S.attention || [];
    /* пока Иван сам ничего не открывал, открыт главный повод: сигналы, а без них дела дня */
    const sel = UI.touched ? UI.sel : (att.length ? 'main' : 'today');
    root.__pA = { S, P, ctx, opts: {}, sel };
    root.classList.add('p-a');
    root.innerHTML =
      (S._test ? '<p class="p-test"><b>Пример</b> · ' + esc(S._test) + '</p>' : '') +
      alarm(S) + moneyCard(S.blocks || {}) + tiles(S, P, ctx) +
      '<section class="p-drawer" id="p-drawer" hidden></section>';
    paintDrawer(root);
    bind(root);
    if (!root.__pTouch) {
      root.__pTouch = true;
      /* после любого нажатия внутри вкладки выбор Ивана важнее выбора по умолчанию */
      root.addEventListener('click', (ev) => {
        const st = root.__pA;
        if (!st || !ev.target.closest('[data-p-tile],[data-p-close],[data-p-grp]')) return;
        UI.touched = true; UI.sel = st.sel; UI.groups = new Set(st.ctx.openGroups);
      });
    }
  }

  /* дела дня в том виде, в каком их ждёт вид: с учётом отметок, которые ещё летят к боту */
  function planerDay() {
    const t = localToday();
    let list = [], load = 0;
    try { const day = dayObj(t); list = entries(day); load = (day && day.load) || 0; } catch (e) { list = []; }
    return { today: t, entries: list, load, done_today: list.filter((e) => e.done).length, total_today: list.length };
  }

  let SNAP = null;                     /* последний снимок сборщика */
  /* wait: запрос в пути · ok: ящик ответил · cache: связи нет, показан снимок из памяти · none: связи нет и снимка нет ·
     nosnap: ящик пуст, сборщик ещё не присылал · bad: ящик ответил, но снимок не прочитался */
  let NET = 'wait';
  let lastTry = 0;

  const emptyBox = (title, text) => '<div class="empty"><b>' + title + '</b>' + text + '</div>';

  function renderPult() {
    const root = document.getElementById('v-pult');
    if (!root) return;
    if (Date.now() - lastTry > 60000) loadPult();
    if (!SNAP) {
      UI.sig = '';
      root.innerHTML = NET === 'none'
        ? emptyBox('Пульт пока пуст', 'Нет связи с ящиком, а в памяти телефона снимка ещё нет. Цифры появятся, как только вернётся сеть')
        : NET === 'nosnap'
          ? emptyBox('Пульт пока пуст', 'Сборщик на Маке ещё не прислал ни одного снимка. Он работает раз в 15 минут, цифры появятся сами')
          : NET === 'bad'
            ? emptyBox('Снимок не прочитался', 'Ящик ответил, но снимок не расшифровался. Остальные вкладки работают. Покажи этот экран Claude')
            : '<div class="skel"></div>';
      return;
    }
    const P = planerDay();
    /* перерисовка только когда что-то изменилось: снимок, дела (в том числе отметка или перенос, которые ещё
       летят к боту) или прошло пять минут */
    const sig = [SNAP.updated, DATA && DATA.updated, Math.floor(Date.now() / 300000),
      P.entries.map((e) => (e.id || '') + ':' + e.s + ':' + (e.done ? 1 : 0)).join(',')].join('|');
    if (sig === UI.sig && root.firstChild) return;
    UI.sig = sig;
    try { paint(root, SNAP, P); } catch (e) {
      UI.sig = '';
      /* причина мелкой строкой: Иван покажет экран, и по ней видно, что чинить */
      root.innerHTML = emptyBox('Пульт не нарисовался', 'Остальные вкладки работают. Покажи этот экран Claude, он починит' +
        '<span class="p-sub p-blk p-why">' + esc(e && e.message ? e.message : String(e)) + '</span>');
      if (window.console) console.error(e);
    }
  }

  /* ---------- запись дохода: шторка самого планера, команда уходит боту тем же путём, что новое дело ---------- */
  /* день по часам телефона (время Ивана, с 22.11 не по Москве): день из снимка бывает вчерашним (снимок из памяти,
     ночь), и тогда в шторке стоял бы один день, а бот записал бы другой */
  function localToday() {
    const m = new Date();
    return m.getFullYear() + '-' + String(m.getMonth() + 1).padStart(2, '0') + '-' + String(m.getDate()).padStart(2, '0');
  }
  /* Бот узнаёт команду «/доход СУММА ₽ что это ГГГГ-ММ-ДД» (planer/income_cmd.py), пишет строку в тетрадь доходов,
     отвечает в чате и запускает сборщик вне очереди. Здесь только сбор полей и отправка: сумма на вкладке меняется
     не сразу, а с новым снимком, поэтому «записано» говорит бот, а не эта шторка */
  function openIncome() {
    const today = localToday();
    openSheet('<h3>Записать доход</h3>' +
      '<label class="fl" for="pIncSum">Сумма, ₽</label><input class="inp" id="pIncSum" inputmode="numeric" autocomplete="off" placeholder="20 000">' +
      '<label class="p-ret"><input type="checkbox" id="pIncRet"><span>это возврат, вычесть из дохода</span></label>' +
      '<label class="fl" for="pIncWhat">Что это</label><input class="inp" id="pIncWhat" autocomplete="off" maxlength="80" placeholder="флагман, перевод СБП">' +
      '<label class="fl" for="pIncDay">День</label><input class="inp" id="pIncDay" type="date" value="' + esc(today) + '" max="' + esc(today) + '">' +
      '<div class="acts"><button class="btn pri" type="button" data-p-inc="go">Записать</button></div>' +
      '<div class="hint">Запись ляжет в тетрадь доходов, бот подтвердит её в чате. Имена учеников не указывай</div>');
    const box = document.getElementById('sheetIn');
    let sent = false;                 /* одна шторка = одна запись: второй Enter и двойное нажатие повтор не шлют */
    const go = () => {
      if (sent) return;
      const raw = box.querySelector('#pIncSum').value.replace(/[\s₽]/g, '');
      if (!/^\d{1,8}$/.test(raw) || +raw === 0) return toast('Сумма цифрами, например 20000');
      const day = box.querySelector('#pIncDay').value || today;
      if (day > localToday()) return toast('День не позже сегодняшнего');
      const what = box.querySelector('#pIncWhat').value.replace(/\s+/g, ' ').trim();
      const sign = box.querySelector('#pIncRet').checked ? '-' : '';
      sent = true;
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      closeSheet();
      /* знак ₽ после суммы и день в конце стоят всегда: бот не спутает сумму с числом в описании,
         а дату в описании с днём записи */
      send({ op: 'say', text: '/доход ' + sign + String(+raw) + ' ₽' + (what ? ' ' + what : '') + ' ' + day });
      toast(sign ? 'Передаю боту возврат, он подтвердит в чате' : 'Передаю боту, он подтвердит запись в чате');
      /* бот запишет строку и запустит сборщик: забираем новый снимок, не дожидаясь обычной минуты */
      [15000, 35000, 70000].forEach((ms) => setTimeout(loadPult, ms));
    };
    box.querySelector('[data-p-inc="go"]').addEventListener('click', go);
    box.querySelectorAll('input:not([type="checkbox"])').forEach((el) => el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go(); }));
    setTimeout(() => { const el = document.getElementById('pIncSum'); if (el) el.focus(); }, 250);
  }

  /* ---------- вкладка «Привычки» (28.12.2026): марафон с 1 января до 1 июля 2027 ----------
     Список: у каждой привычки 7 клеточек текущей недели, понедельник первым. Нажатие на название открывает все
     клеточки марафона. Правда лежит на Маке (planer/habits.py), сюда приходит в DATA.habits. Отметка уходит боту командой
     «/привычка {…}» тем же путём, что запись дохода, и до ответа Мака рисуется поверх данных из очереди pending() */
  const HB_START = '2027-01-01';                           /* раньше этого дня отметки пробные */
  const HB_END = '2027-07-01', HB_DAYS = 180, HB_MAX = 366;   /* край и запасная длина - как в habits.py */
  const HB_ROW = 8;                                        /* 8 в ряд: любой месяц ложится в четыре ряда */
  const HB_WD = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
  const HB_MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const HB_MONTH = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  let hbOpen = null, hbScroll = 0, hbArm = false;
  const hbYmd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const hbPlus = (s, n) => { const d = new Date(s + 'T12:00'); d.setDate(d.getDate() + n); return hbYmd(d); };
  const hbDiff = (a, b) => Math.round((new Date(b + 'T12:00') - new Date(a + 'T12:00')) / 864e5);
  const hbDate = (s) => { const d = new Date(s + 'T12:00'); return d.getDate() + NB + HB_MON[d.getMonth()]; };
  const hbIsDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(new Date(s + 'T12:00'));

  const hbEndFor = (start) => (start < HB_END ? HB_END : hbPlus(start, HB_DAYS - 1));
  const hbMake = (h, marks) => ({ id: h.id, title: h.title, start: h.start, end: h.end || hbEndFor(h.start), marks: new Set(marks) });

  /* данные Мака плюс то, что ещё летит к нему: каждая команда ставит состояние, поэтому порядок касаний и решает */
  function hbList() {
    const m = new Map();
    ((DATA && DATA.habits) || []).forEach((h) => m.set(h.id, hbMake(h, h.marks || [])));
    pending().forEach((p) => {
      const a = p.hab;
      if (!a) return;
      if (a.op === 'add') { if (!m.has(a.id)) m.set(a.id, hbMake(a, [])); return; }
      const h = m.get(a.id);
      if (!h) return;
      if (a.op === 'del') m.delete(a.id);
      if (a.op === 'edit') { h.title = a.title; h.start = a.start; h.end = a.end || hbEndFor(a.start); }
      if (a.op === 'mark') { if (a.on) h.marks.add(a.date); else h.marks.delete(a.date); }
    });
    return [...m.values()];
  }
  /* марафон идёт с 1 января (слово Ивана 28.12): отметки до этого дня пробные, в счёт и в серию марафона не входят */
  function hbStat(h, today) {
    const end = h.end, first = h.start < HB_START && end >= HB_START ? HB_START : h.start;
    const demo = today >= h.start && today < first;
    const from = demo ? h.start : first, to = demo ? hbPlus(first, -1) : end;
    let done = 0;
    h.marks.forEach((d) => { if (d >= from && d <= to) done += 1; });
    /* серия: сегодня ещё не отмечено - считаем со вчера, день не кончился */
    let row = 0, d = today > to ? to : today;
    if (!h.marks.has(d) && d === today) d = hbPlus(d, -1);
    while (d >= from && h.marks.has(d)) { row += 1; d = hbPlus(d, -1); }
    /* day: какой сегодня день марафона, меньше 1 = ещё не начался; trial: сколько пробных дней до него */
    return { day: hbDiff(first, today) + 1, total: hbDiff(first, end) + 1, trial: hbDiff(h.start, first), first, demo, end, done, row };
  }
  const hbWhen = (h, s) => (s.demo ? 'пробные дни · старт ' + hbDate(s.first) : s.day < 1 ? 'старт ' + hbDate(s.first)
    : s.day > s.total ? 'марафон окончен' : 'день ' + s.day + ' из ' + s.total);
  /* блоки большого экрана: пробные дни, потом календарные месяцы, каждый с 1-го числа */
  function hbBlocks(h, s) {
    const out = [];
    if (s.trial) {
      const b = hbPlus(s.first, -1), same = h.start.slice(0, 7) === b.slice(0, 7);
      out.push({ name: 'Пробные дни · ' + (h.start === b ? hbDate(b) : (same ? +h.start.slice(8) + '-' : hbDate(h.start) + ' - ') + hbDate(b)), a: h.start, b });
    }
    for (let a = s.first.slice(0, 8) + '01'; a <= h.end;) {
      const next = hbPlus(a, 31).slice(0, 8) + '01', b = hbPlus(next, -1);
      out.push({ name: HB_MONTH[+a.slice(5, 7) - 1], a, b: b < h.end ? b : h.end });
      a = next;
    }
    return out;
  }

  function hbCell(h, s, date, today, inner, label) {
    const on = h.marks.has(date), out = date < h.start || date > s.end;
    const cls = 'hb-c' + (out ? ' hb-out' : on ? ' hb-on' : date > today ? ' hb-next' : date < today ? ' hb-miss' : '') + (date === today ? ' hb-today' : '');
    return '<button type="button" class="' + cls + '" data-hb-mark="' + date + '" data-hb-id="' + esc(h.id) + '" aria-pressed="' + (on && !out) + '" aria-label="' + esc(label) + '">' + inner + '</button>';
  }
  const HB_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 12.5l4.3 4.3 8.7-9.3"/></svg>';
  const HB_PEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z"/><path d="M14.5 6.5l3 3"/></svg>';

  function hbCard(h, today) {
    const s = hbStat(h, today);
    const mon = hbPlus(today, -((new Date(today + 'T12:00').getDay() + 6) % 7));
    let week = '';
    for (let i = 0; i < 7; i += 1) {
      const d = hbPlus(mon, i);
      week += '<div class="hb-d' + (d === today ? ' hb-now' : '') + '"><span>' + HB_WD[i] + '</span>' + hbCell(h, s, d, today, HB_CHECK, h.title + ', ' + HB_WD[i] + ' ' + hbDate(d)) + '</div>';
    }
    return '<article class="hb-card"><div class="hb-top"><button type="button" class="hb-name" data-hb-open="' + esc(h.id) + '"><b>' + esc(h.title) + '</b>' +
      '<span>' + hbWhen(h, s) + ' · отмечено ' + s.done + ' <i aria-hidden="true">›</i></span></button>' +
      '<button type="button" class="hb-pen" data-hb-edit="' + esc(h.id) + '" aria-label="Изменить привычку">' + HB_PEN + '</button></div>' +
      '<div class="hb-week">' + week + '</div></article>';
  }
  function hbBig(h, today) {
    const s = hbStat(h, today);
    let html = '<button type="button" class="hb-back" data-hb-back="1">‹ Все привычки</button>' +
      '<h2 class="hb-h">' + esc(h.title) + '</h2><p class="hb-sub">' + hbWhen(h, s) + ' · ' + hbDate(s.first) + ' - ' + hbDate(s.end) + '</p>' +
      '<div class="hb-stats"><div><b>' + s.done + '</b><span>отмечено из ' + (s.demo ? s.trial + ' пробных' : s.total) + '</span></div><div><b>' + s.row + '</b><span>подряд</span></div>' +
      (s.demo ? '<div><b>' + hbDiff(today, s.first) + '</b><span>до старта, дней</span></div></div>'
        : '<div><b>' + Math.max(0, s.total - Math.max(0, s.day - 1)) + '</b><span>дней впереди</span></div></div>');
    hbBlocks(h, s).forEach((m) => {
      let cells = '', done = 0, all = 0;
      for (let d = m.a; d <= m.b; d = hbPlus(d, 1)) {
        if (d >= h.start) { all += 1; if (h.marks.has(d)) done += 1; }
        cells += hbCell(h, s, d, today, String(+d.slice(8)), hbDate(d));
      }
      html += '<div class="hb-mon"><span>' + m.name + '</span><b>' + done + '/' + all + '</b></div>' +
        '<div class="hb-grid" style="grid-template-columns:repeat(' + HB_ROW + ',1fr)">' + cells + '</div>';
    });
    return html + '<button type="button" class="btn hb-wide" data-hb-edit="' + esc(h.id) + '">Изменить привычку</button>';
  }
  function renderHabits() {
    const root = document.getElementById('v-habits');
    if (!root) return;
    if (DATA && DATA.habits_bad) { root.innerHTML = emptyBox('Привычки не прочитались', 'Отметки на Маке целы, но файл не открылся. Покажи этот экран Claude'); return; }
    const today = localToday(), list = hbList();
    const h = hbOpen && list.find((x) => x.id === hbOpen);
    if (h) { root.innerHTML = hbBig(h, today); return; }
    hbOpen = null;
    root.innerHTML = (list.length ? list.map((x) => hbCard(x, today)).join('')
      : emptyBox('Привычек пока нет', 'Добавь первую: у неё появятся 7 клеточек недели и клеточки всего марафона до 1 июля')) +
      '<button type="button" class="btn hb-wide hb-add" data-hb-edit="">+ Добавить привычку</button>';
  }

  /* ---------- шторка: новая привычка или правка ---------- */
  function hbCount(start, end) {
    const s = hbStat({ start, end, marks: new Set() }, localToday());
    return 'Клеточек в марафоне: ' + s.total + (s.trial ? ', до него пробных дней: ' + s.trial : '');
  }
  function hbBad(start, end) {
    if (!hbIsDate(start) || !hbIsDate(end)) return 'Выбери первый и последний день';
    if (end < start) return 'Последний день раньше первого';
    return hbDiff(start, end) + 1 > HB_MAX ? 'Марафон длиннее года не поместится' : '';
  }
  function hbSheet(id) {
    const h = id ? hbList().find((x) => x.id === id) : null;
    if (id && !h) return;
    const today = localToday(), start = h ? h.start : today, last = h ? h.end : hbEndFor(today);
    hbArm = false;
    openSheet('<h3>' + (h ? 'Изменить привычку' : 'Новая привычка') + '</h3>' +
      '<label class="fl" for="hbTitle">Название</label><input class="inp" id="hbTitle" autocomplete="off" maxlength="80" placeholder="Например: зарядка 10 минут" value="' + esc(h ? h.title : '') + '">' +
      '<div class="frow"><div><label class="fl" for="hbStart">Первый день</label><input class="inp" id="hbStart" type="date" value="' + esc(start) + '"></div>' +
      '<div><label class="fl" for="hbLast">Последний день</label><input class="inp" id="hbLast" type="date" value="' + esc(last) + '"></div></div>' +
      '<div class="hint" id="hbEnd"></div>' +
      '<div class="acts"><button class="btn pri" type="button" data-hb-save="' + esc(h ? h.id : '') + '">' + (h ? 'Сохранить' : 'Добавить') + '</button>' +
      (h ? '<button class="btn warn wide" type="button" data-hb-del="' + esc(h.id) + '">Удалить привычку</button>' : '') + '</div>');
    const st = document.getElementById('hbStart'), la = document.getElementById('hbLast'), ti = document.getElementById('hbTitle');
    const end = () => { document.getElementById('hbEnd').textContent = hbBad(st.value, la.value) || hbCount(st.value, la.value); };
    st.addEventListener('input', end);
    la.addEventListener('input', end);
    end();
    ti.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') hbSave(h ? h.id : ''); });
    if (!h) setTimeout(() => { if (document.contains(ti)) ti.focus(); }, 250);
  }
  const hbSend = (a) => send({ op: 'say', text: '/привычка ' + JSON.stringify(a), hab: a });
  function hbHide() {
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    closeSheet();
  }
  function hbSave(id) {
    const sheet = document.getElementById('sheet'), ti = document.getElementById('hbTitle'), st = document.getElementById('hbStart'), la = document.getElementById('hbLast');
    if (!ti || !sheet.classList.contains('on')) return;      /* шторка уже закрыта: второе нажатие не добавляет вторую привычку */
    const title = ti.value.replace(/\s+/g, ' ').trim(), start = st.value, end = la.value, bad = hbBad(start, end);
    if (!title) return toast('Напиши название привычки');
    if (bad) return toast(bad);
    hbHide();
    if (!id) {
      hbSend({ op: 'add', id: 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title, start, end });
      return toast('Привычка добавлена');
    }
    const h = hbList().find((x) => x.id === id);
    if (!h || (h.title === title && h.start === start && h.end === end)) return;
    hbSend({ op: 'edit', id, title, start, end });
    toast('Сохранено');
  }
  function hbMark(id, date) {
    const h = hbList().find((x) => x.id === id);
    if (!h) return;
    const s = hbStat(h, localToday());
    if (date < h.start) return toast('Привычка начинается ' + hbDate(h.start) + '. Дату можно сменить карандашом');
    if (date > s.end) return toast('Марафон закончился ' + hbDate(s.end));
    if (date > localToday()) return toast('Этот день ещё не наступил');
    const on = !h.marks.has(date);
    hbSend({ op: 'mark', id, date, on });
    if (hbOpen || date !== localToday()) toast(hbDate(date) + (on ? ': отмечено' : ': отметка снята'));
  }
  /* повторное нажатие на кнопку вкладки возвращает от одной привычки к списку: раньше обработчика планера */
  document.addEventListener('click', (ev) => { if (ev.target.closest('.tab[data-v="habits"]')) hbOpen = null; }, true);
  document.addEventListener('click', (ev) => {
    const t = ev.target.closest('button');
    if (!t) return;
    const d = t.dataset;
    if (d.hbMark) return hbMark(d.hbId, d.hbMark);
    if (d.hbOpen) { hbScroll = window.scrollY; hbOpen = d.hbOpen; renderHabits(); return window.scrollTo(0, 0); }
    if (d.hbBack) { hbOpen = null; renderHabits(); return window.scrollTo(0, hbScroll); }
    if (d.hbEdit !== undefined) return hbSheet(d.hbEdit);
    if (d.hbSave !== undefined) return hbSave(d.hbSave);
    if (d.hbDel) {
      if (!hbArm) { hbArm = true; t.classList.add('arm'); t.textContent = 'Точно удалить со всеми отметками?'; return; }
      hbHide();
      hbOpen = null;
      hbSend({ op: 'del', id: d.hbDel });
      toast('Привычка удалена');
    }
  });
  window.renderHabits = renderHabits;

  /* ---------- снимок: ящик planer-relay, запасной вариант - память телефона ---------- */
  function onPult() { return typeof VIEW !== 'undefined' && VIEW === 'pult'; }
  function repaint() { if (onPult() && DATA) render(); }
  /* снимку верим, только если у него читается время и есть блоки: битый не должен ни показаться, ни застрять в памяти */
  const goodSnap = (x) => !!x && typeof x.blocks === 'object' && x.blocks !== null && isFinite(Date.parse(x.updated));

  let busy = null;
  function loadPult() { if (!busy) busy = doLoadPult().finally(() => { busy = null; }); return busy; }
  async function doLoadPult() {
    lastTry = Date.now();
    const pass = password();
    if (!pass) return;                                     /* без ключа планер сам покажет замок */
    if (!SNAP) {
      const c = store.get('pult');
      if (goodSnap(c)) { SNAP = c; repaint(); }            /* NET остаётся wait: запрос ещё в пути, «нет связи» говорить рано */
    }
    let step = 'net';
    try {
      const blob = await fetchBlob(RELAY + '/pult?t=' + Date.now(), 8000);
      step = 'read';
      const snap = await decrypt(blob, pass);
      if (!goodSnap(snap)) throw new Error('снимок без полей');
      if (!SNAP || Date.parse(snap.updated) >= Date.parse(SNAP.updated)) { SNAP = snap; store.set('pult', snap); }
      NET = 'ok';
    } catch (e) {
      /* любая неудача = показываем то, что есть, без замка и окон, но причину называем как есть:
         ящик пуст (сборщик ещё не присылал), снимок не прочитался (ключ или формат), иначе нет связи */
      if (step === 'read') NET = 'bad';
      else if (/HTTP 404/.test(String(e && e.message))) NET = 'nosnap';
      else NET = SNAP ? 'cache' : 'none';
    }
    repaint();
  }

  /* строка под шапкой, пока открыт Пульт: когда собран снимок и можно ли ему верить */
  const MON3S = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  function stamp(iso) {
    const d = new Date(iso), n = new Date();
    const t = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    const same = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
    return same ? t : d.getDate() + NB + MON3S[d.getMonth()] + ' ' + t;
  }
  const NO_SNAP = { none: 'нет связи, снимка пульта ещё нет', nosnap: 'сборщик ещё не прислал снимок', bad: 'снимок пульта не прочитался' };
  function pultSync() {
    if (!SNAP) return { text: NO_SNAP[NET] || 'загружаю пульт…', stale: !!NO_SNAP[NET] };
    const at = stamp(SNAP.updated);
    if (NET === 'wait') return { text: 'снимок от ' + at + ', обновляю…', stale: false };
    if (NET === 'cache') return { text: 'нет связи, снимок от ' + at, stale: true };
    if (NET === 'nosnap' || NET === 'bad') return { text: 'свежий снимок не пришёл, показан от ' + at, stale: true };
    const old = !((Date.now() - Date.parse(SNAP.updated)) / 60000 < STALE_MIN);
    return { text: (old ? 'пульт давно не обновлялся, снимок от ' : 'пульт обновлён ') + at, stale: old };
  }

  window.renderPult = renderPult;
  window.loadPult = loadPult;
  window.pultSync = pultSync;

  /* новая выкладка (22.11): страница сама не перезагружается, iPhone держит приложение в памяти, и после выкладки
     Иван видел старый код. При возврате на экран и раз в 10 минут сверяем версии файлов (?v=) в свежем index.html
     с загруженными; вышла новая - тихо перезагружаемся. Не трогаем открытую шторку, на одну версию перезагрузка
     одна (если кэш браузера опять отдал старое, второй раз не крутимся). Очередь правок живёт в хранилище и переживёт */
  const VER_RE = /(?:app|pult)\.(?:js|css)\?v=[\w.-]+/g;
  const loadedVer = () => [...document.querySelectorAll('script[src],link[rel="stylesheet"][href]')]
    .map((el) => ((el.getAttribute('src') || el.getAttribute('href') || '').match(VER_RE) || [])[0]).filter(Boolean).sort().join(' ');
  let verAt = 0;
  async function checkVersion() {
    if (document.hidden || Date.now() - verAt < 60000) return;
    verAt = Date.now();
    try {
      const r = await fetch('index.html?_=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) return;
      const fresh = ((await r.text()).match(VER_RE) || []).sort().join(' ');
      if (!fresh || fresh === loadedVer()) return;
      let done = '';
      try { done = localStorage.getItem('pultReloadFor') || ''; } catch (e) { /* хранилище закрыто */ }
      if (done === fresh || document.querySelector('#sheet.on')) return;
      try { localStorage.setItem('pultReloadFor', fresh); } catch (e) { /* без отметки тоже можно */ }
      location.reload();
    } catch (e) { /* нет связи: проверим при следующем возврате */ }
  }
  window.pultCheckVersion = (force) => { if (force) verAt = 0; return checkVersion(); };   /* force - для проверок */

  loadPult();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkVersion(); });
  setInterval(() => { verAt = 0; checkVersion(); }, 600000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && onPult()) loadPult(); });
  setInterval(() => { if (!document.hidden && onPult()) loadPult(); }, 60000);
})();

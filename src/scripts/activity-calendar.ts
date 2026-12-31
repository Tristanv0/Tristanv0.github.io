import { buildActivityCalendar, activityColor, circlePose, preferredActivity, calendarActivityModal, clampCalendarMonthOffset, type CalendarActivity } from '../data/activity-calendar';
import { CALENDAR_DAY_CLASS, CALENDAR_TITLE_CLASS, CALENDAR_TITLE_FADE, WORKOUT_TIME_ZONE, workoutDateKey } from '../data/workout-calendar';
import { createCalendarStack, type CalendarStack } from './calendar-stack';
import { createActivityCalendarHover } from './activity-calendar-hover';
import type { HobbyChangeDetail } from './hobby-tabs';

export function initActivityCalendars() {
  document.querySelectorAll<HTMLElement>('[data-activity-calendar]').forEach(calendar => {
    const heading = calendar.querySelector<HTMLElement>('[data-calendar-month]')!;
    const previous = calendar.querySelector<HTMLButtonElement>('[data-calendar-previous]')!;
    const next = calendar.querySelector<HTMLButtonElement>('[data-calendar-next]')!;
    const table = calendar.querySelector<HTMLTableElement>('[data-calendar-table]')!;
    const body = calendar.querySelector<HTMLTableSectionElement>('[data-calendar-days]')!;
    const section = calendar.closest<HTMLElement>('[data-hobbies]');
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const stacks = new Map<HTMLElement, CalendarStack>();
    const hover = createActivityCalendarHover(calendar, body, motion, stacks);
    const timeZone = calendar.dataset.timeZone || WORKOUT_TIME_ZONE;
    let activeHobby = section?.querySelector<HTMLElement>('[data-hobby-tab][aria-selected="true"]')?.dataset.hobbyTab ?? 'running';
    let fingerprint = '', visible = false, suspended = false, disposed = false;
    let monthOffset = 0, requestedOffset = 0, navigating = false, anchorMonth = '';
    let pulse: Animation | null = null;
    const transitions = new Set<Animation>();
    const anchorRows = buildActivityCalendar(new Date(), [], timeZone).weeks.length;
    let anchorWidth = -1;
    function updateAnchor() {
      // Capture the starting month's height as a stable reference. Navigation
      // changes the body's height, not the calendar heading's top position.
      if (disposed || getComputedStyle(calendar).position !== 'absolute' || !body.rows.length) return;
      const spacing = getComputedStyle(table).borderSpacing.split(' ');
      const rowGap = parseFloat(spacing[1] ?? spacing[0]) || 0;
      const bodyHeight = body.getBoundingClientRect().height;
      const rowPitch = (bodyHeight + rowGap) / body.rows.length;
      const referenceHeight = calendar.offsetHeight - bodyHeight + rowPitch * anchorRows - rowGap;
      calendar.style.setProperty('--calendar-anchor-height', `${referenceHeight}px`);
    }
    const anchorObserver = new ResizeObserver(() => {
      const width = calendar.getBoundingClientRect().width;
      if (Math.abs(width - anchorWidth) < 0.5) return;
      anchorWidth = width;
      updateAnchor();
    });


    function syncNavigation() {
      const older = clampCalendarMonthOffset(requestedOffset - 1) !== requestedOffset;
      const newer = requestedOffset < 0;
      const focused = document.activeElement;
      previous.hidden = !older;
      next.hidden = !newer;
      // A boundary click may hide its own button; keep keyboard focus useful.
      if (focused === previous && !older) next.focus({ preventScroll: true });
      if (focused === next && !newer) previous.focus({ preventScroll: true });
    }
    function updatePulse() {
      if (!visible || document.hidden || motion.matches || navigating) { pulse?.cancel(); pulse = null; return; }
      if (pulse) return;
      const dot = calendar.querySelector<HTMLElement>('[data-calendar-today-dot]');
      if (dot) pulse = dot.animate([{ opacity: 1 }, { opacity: .35 }, { opacity: 1 }], { duration: 1400, iterations: Infinity, easing: 'ease-in-out' });
    }
    function render() {
      const source = calendar.dataset.calendarActivities || '[]';
      let entries: CalendarActivity[] = [];
      try { const parsed = JSON.parse(source); if (Array.isArray(parsed)) entries = parsed; } catch { /* An invalid source renders an empty calendar. */ }
      const now = new Date();
      const currentMonth = workoutDateKey(now.toISOString(), timeZone)!.slice(0, 7);
      if (anchorMonth && anchorMonth !== currentMonth) {
        const serial = (value: string) => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7));
        const passed = serial(currentMonth) - serial(anchorMonth);
        // Follow the current month at the live edge; preserve a historical view
        // across midnight/month rollover until it leaves the six-month range.
        if (monthOffset < 0) monthOffset = clampCalendarMonthOffset(monthOffset - passed);
        if (requestedOffset < 0) requestedOffset = clampCalendarMonthOffset(requestedOffset - passed);
      }
      anchorMonth = currentMonth;
      const model = buildActivityCalendar(now, entries, timeZone, monthOffset);
      const nextFingerprint = `${model.today}:${model.monthKey}:${source}`;
      syncNavigation();
      if (fingerprint === nextFingerprint) { updatePulse(); return; }
      fingerprint = nextFingerprint;
      hover.stop(); stacks.forEach(stack => stack.dispose()); stacks.clear();
      pulse?.cancel(); pulse = null;
      heading.textContent = model.monthLabel;
      calendar.dataset.calendarMonthOffset = String(monthOffset);
      calendar.dataset.calendarMonthKey = model.monthKey;
      table.setAttribute('aria-label', `${model.monthLabel} hobby activities`);
      const fragment = document.createDocumentFragment();
      model.weeks.forEach(week => {
        const row = document.createElement('tr');
        week.forEach(day => {
          const cell = document.createElement('td');
          cell.className = 'h-11 p-0 align-top tablet:h-12';
          if (!day) { cell.setAttribute('aria-hidden', 'true'); row.append(cell); return; }
          const entries = day.activities;
          const front = preferredActivity(entries, activeHobby);
          if (entries.length) {
            if (!entries.some(entry => calendarActivityModal(entry))) cell.tabIndex = 0;
            cell.dataset.calendarEntry = '';
            cell.dataset.calendarItems = JSON.stringify(entries);
          }
          const circle = document.createElement('span');
          circle.className = `${CALENDAR_DAY_CLASS} ${entries.length || day.today ? 'text-white' : 'text-ink'}`;
          circle.dataset.calendarDay = day.date;
          if (day.today) circle.dataset.calendarTodayDot = '';
          entries.forEach((entry, index) => {
            const modalId = calendarActivityModal(entry);
            const layer = document.createElement(modalId ? 'button' : 'span');
            layer.className = 'absolute inset-0 rounded-full border';
            if (layer instanceof HTMLButtonElement && modalId) {
              layer.type = 'button';
              layer.className += ' cursor-pointer p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hobby-color)]';
              layer.dataset.calendarModalTrigger = '';
              layer.dataset.activityModal = modalId;
              layer.setAttribute('aria-label', `View ${entry.hobby === 'gym' ? entry.title : 'badminton results'} for ${entry.date}`);
              layer.setAttribute('aria-haspopup', 'dialog');
              layer.setAttribute('aria-expanded', 'false');
              layer.setAttribute('aria-controls', modalId);
            } else {
              layer.setAttribute('aria-hidden', 'true');
            }
            layer.dataset.calendarCircle = String(index);
            layer.dataset.calendarHobby = entry.hobby;
            Object.assign(layer.style, { backgroundColor: activityColor(entry.hobby), ...circlePose(index, front, entries.length) });
            circle.append(layer);
          });
          if (day.today && !entries.length) {
            const today = document.createElement('span');
            today.className = 'absolute inset-0 rounded-full bg-[var(--hobby-color)] transition-colors duration-200';
            today.setAttribute('aria-hidden', 'true'); circle.append(today);
          }
          const date = document.createElement('time');
          date.className = 'pointer-events-none relative z-[100]';
          date.dateTime = day.date; date.textContent = String(day.day); date.setAttribute('aria-label', day.label);
          if (day.today) date.setAttribute('aria-current', 'date');
          circle.append(date); cell.append(circle);
          if (entries.length) {
            const label = document.createElement('span'), title = document.createElement('span');
            label.className = CALENDAR_TITLE_CLASS; label.dataset.calendarWorkoutTitle = ''; label.setAttribute('aria-hidden', 'true');
            title.className = 'shrink-0'; title.textContent = entries[front].title;
            if (Array.from(entries[front].title).length > 10) label.style.cssText = CALENDAR_TITLE_FADE;
            label.append(title); cell.append(label);
            stacks.set(cell, createCalendarStack(cell, entries, motion, activeHobby));
          }
          row.append(cell);
        });
        fragment.append(row);
      });
      body.replaceChildren(fragment); updatePulse();
    }
    function refresh() {
      if (document.hidden) {
        suspended = true;
        transitions.forEach(animation => animation.finish());
        hover.stop(); stacks.forEach(stack => stack.cancel()); updatePulse(); return;
      }
      if (navigating) return;
      if (suspended) { stacks.forEach(stack => { void stack.reset(); }); suspended = false; }
      render();
    }
    async function slide(from: string, to: string) {
      if (disposed || motion.matches || typeof table.animate !== 'function') return;
      const animation = table.animate([{ transform: from }, { transform: to }], {
        duration: 240, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', fill: 'both',
      });
      transitions.add(animation);
      try { await animation.finished; } catch { /* Disposal and motion changes may end the slide early. */ }
      finally { animation.cancel(); transitions.delete(animation); }
    }
    async function navigate(delta: number) {
      requestedOffset = clampCalendarMonthOffset(requestedOffset + delta);
      syncNavigation();
      if (navigating || requestedOffset === monthOffset || disposed) return;
      navigating = true;
      table.inert = true;
      table.setAttribute('aria-busy', 'true');
      hover.stop(); stacks.forEach(stack => stack.cancel()); updatePulse();
      try {
        while (!disposed && requestedOffset !== monthOffset) {
          const target = requestedOffset;
          const direction = target > monthOffset ? 1 : -1;
          await slide('translateX(0)', `translateX(${-105 * direction}%)`);
          if (disposed) return;
          monthOffset = target;
          render();
          await slide(`translateX(${105 * direction}%)`, 'translateX(0)');
        }
      } finally {
        navigating = false;
        table.inert = false;
        table.removeAttribute('aria-busy');
        if (!disposed) refresh();
      }
    }
    // Captions may wrap over the marker on a mixed-activity day. A click on
    // the day or its caption should open the activity currently at the front.
    const onDayClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || event.target.closest('[data-calendar-modal-trigger]')) return;
      const cell = event.target.closest<HTMLElement>('[data-calendar-entry]');
      if (!cell || !body.contains(cell)) return;
      const stack = stacks.get(cell);
      if (!stack || !calendarActivityModal(stack.entries[stack.front])) return;
      cell.querySelector<HTMLButtonElement>(`button[data-calendar-circle="${stack.front}"]`)?.click();
    };
    const onPrevious = () => { void navigate(-1); };
    const onNext = () => { void navigate(1); };
    const onHobbyChange = (event: Event) => {
      activeHobby = (event as CustomEvent<HobbyChangeDetail>).detail.hobby;
      hover.stop();
      stacks.forEach(stack => { void stack.prefer(activeHobby); });
    };
    const onMotionChange = () => {
      if (motion.matches) transitions.forEach(animation => animation.finish());
      stacks.forEach(stack => { void stack.prefer(activeHobby); }); hover.restart(); updatePulse();
    };
    refresh();
    updateAnchor();
    anchorObserver.observe(calendar);
    void document.fonts.ready.then(() => updateAnchor());
    body.addEventListener('click', onDayClick);
    previous.addEventListener('click', onPrevious);
    next.addEventListener('click', onNext);
    const observer = new IntersectionObserver(entries => {
      visible = entries[0].isIntersecting;
      if (!visible) { hover.stop(); stacks.forEach(stack => stack.cancel()); }
      else stacks.forEach(stack => { void stack.reset(); });
      updatePulse();
    });
    observer.observe(calendar);
    const timer = setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    motion.addEventListener('change', onMotionChange);
    section?.addEventListener('hobby:change', onHobbyChange);
    document.addEventListener('astro:before-swap', () => {
      disposed = true;
      anchorObserver.disconnect();
      transitions.forEach(animation => animation.cancel()); transitions.clear();
      pulse?.cancel(); hover.dispose(); stacks.forEach(stack => stack.dispose()); observer.disconnect(); clearInterval(timer);
      body.removeEventListener('click', onDayClick);
      previous.removeEventListener('click', onPrevious);
      next.removeEventListener('click', onNext);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      motion.removeEventListener('change', onMotionChange);
      section?.removeEventListener('hobby:change', onHobbyChange);
    }, { once: true });
  });
}

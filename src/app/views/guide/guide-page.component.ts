import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PlannerStateService } from '../../services/planner-state.service';

@Component({
  selector: 'dp-guide-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    <div class="text-center flex flex-col gap-1">
      <h1 class="text-xl font-bold tracking-tight m-0">How to use Daily Planner</h1>
      <p class="text-xs sm:text-sm muted m-0">
        A simple workflow to turn goals into calm, focused days.
      </p>
    </div>

    <!-- 1. Plan in 4 simple layers -->
    <section class="card bg-base-100 border border-base-300" data-testid="guide-layers">
      <div class="card-body p-4 gap-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-base font-bold m-0">1. Plan in 4 simple layers</h2>
          <a routerLink="/plan/goals" class="link text-xs font-medium">Open Goals →</a>
        </div>
        <p class="text-xs muted m-0">
          Don’t break down the whole year at once. Link Annual → Quarterly → Monthly → Weekly goals into a tree, and break down only this quarter.
        </p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
          <div class="p-3 rounded-lg bg-base-200/70 border border-base-300">
            <div class="font-semibold">Annual themes (2–4)</div>
            <p class="text-xs muted m-0 mt-0.5">
              Broad directions for the year — set in Month or Year in Review.
            </p>
          </div>
          <div class="p-3 rounded-lg bg-base-200/70 border border-base-300">
            <div class="font-semibold">Quarterly outcomes (2–3)</div>
            <p class="text-xs muted m-0 mt-0.5">
              Concrete 90-day milestones you want to finish this quarter.
            </p>
          </div>
          <div class="p-3 rounded-lg bg-base-200/70 border border-base-300">
            <div class="font-semibold">Bucket (small tasks)</div>
            <p class="text-xs muted m-0 mt-0.5">
              Browse everything by category or goal in <a routerLink="/plan/buckets" class="link">Plan → Buckets</a>. Click <b>Link tasks</b> on a goal to attach existing Bucket tasks or add child tasks linked with <b>◎ Goal</b>.
            </p>
          </div>
          <div class="p-3 rounded-lg bg-base-200/70 border border-base-300">
            <div class="font-semibold">Today (Daily plan)</div>
            <p class="text-xs muted m-0 mt-0.5">
              Pull only <b>1–3 tasks</b> into Today each morning so you finish what you plan.
            </p>
          </div>
        </div>
      </div>
    </section>

    <!-- 2. Your daily loop -->
    <section class="card bg-base-100 border border-base-300" data-testid="guide-daily-loop">
      <div class="card-body p-4 gap-3">
        <h2 class="text-base font-bold m-0">2. Your daily loop</h2>
        <ol class="flex flex-col gap-2.5 m-0 p-0 list-none text-sm">
          <li class="flex items-start gap-2.5">
            <span class="badge badge-primary badge-sm flex-none mt-0.5">1</span>
            <div>
              <div class="font-semibold">Morning — Kickoff</div>
              <p class="text-xs muted m-0">
                Review what carried over, pick 1–3 realistic tasks, and star one <b>★ Main event</b> to anchor the day.
              </p>
            </div>
          </li>
          <li class="flex items-start gap-2.5">
            <span class="badge badge-primary badge-sm flex-none mt-0.5">2</span>
            <div>
              <div class="font-semibold">Focus deeply — ▶ Focus</div>
              <p class="text-xs muted m-0">
                Choose a session length (15m, 25m, 45m, or 50m). Drop stray thoughts into the <b>Parking Lot</b> so they save into the <i>Parked</i> category without breaking your flow.
              </p>
            </div>
          </li>
          <li class="flex items-start gap-2.5">
            <span class="badge badge-primary badge-sm flex-none mt-0.5">3</span>
            <div>
              <div class="font-semibold">Evening — Wrap up</div>
              <p class="text-xs muted m-0">
                Close the loop and jot down <b>First thing tomorrow</b> so the next morning starts with zero friction.
              </p>
            </div>
          </li>
        </ol>
      </div>
    </section>

    <!-- 3. Stay calm & unstuck -->
    <section class="card bg-base-100 border border-base-300" data-testid="guide-stay-calm">
      <div class="card-body p-4 gap-2.5">
        <h2 class="text-base font-bold m-0">3. Stay calm &amp; unstuck</h2>
        <ul class="flex flex-col gap-2 m-0 p-0 list-none text-xs sm:text-sm">
          <li>
            <b>Work / Personal lens:</b> Hide unrelated categories on Today and Week so you only see the mode you’re in.
          </li>
          <li>
            <b>Start reminders:</b> Give a task a start time and turn on reminders in Settings to get a nudge with <b>Start focus</b> and <b>Snooze</b>. In a browser, keep the planner open.
          </li>
          <li>
            <b>Waiting on:</b> Mark blocked tasks with who or what you’re waiting on. They tuck away neatly and won’t pile up as rollovers.
          </li>
          <li>
            <b>Unstick:</b> If a task rolls over 3+ times, hit <b>Unstick</b> to break off one tiny first step, send it back to the Bucket, schedule next Monday, or drop it.
          </li>
          <li>
            <b>Flexible habits:</b> Aim for realistic weekly targets (like <b>3x/wk</b> or <b>4x/wk</b>) instead of forcing daily perfection.
          </li>
          <li>
            <b>Repeat &amp; Templates:</b> Use <b>Weekdays</b>, <b>Weekly</b>, <b>Biweekly</b>, <b>Monthly</b>, or <b>Quarterly</b> recurrence (future monthly Bucket tasks stay hidden until their month arrives) and save repeatable checklists as templates.
          </li>
        </ul>
      </div>
    </section>

    <!-- 4. Weekly & New Year reset -->
    <section class="card bg-base-100 border border-base-300" data-testid="guide-review">
      <div class="card-body p-4 gap-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-base font-bold m-0">4. Weekly &amp; New Year reset</h2>
          <a routerLink="/review" class="link text-xs font-medium">Open Review →</a>
        </div>
        <ul class="flex flex-col gap-2 m-0 p-0 list-none text-xs sm:text-sm">
          <li>
            <b>5-minute weekly review:</b> Check your <b>Peak hours</b>, 4-week trends, <b>Chronic rollovers</b>, and <b>Stale Bucket radar</b> (14d+ idle). Keep what matters and drop the rest.
          </li>
          <li>
            <b>Goal Tree:</b> Open <b>Plan → Goals</b> and pick any theme or goal to view its full subtree — completed vs uncompleted sub-goals and tasks — with automatic roll-up.
          </li>
          <li>
            <b>Year in Review:</b> Switch to <b>Year in Review</b> to see your yearly highlights, triage your Bucket with a clean slate, and set next year’s themes and Q1 outcomes.
          </li>
        </ul>
      </div>
    </section>

    <!-- 5. Shortcuts & power tips -->
    <section class="card bg-base-100 border border-base-300" data-testid="guide-shortcuts">
      <div class="card-body p-4 gap-3">
        <h2 class="text-base font-bold m-0">5. Shortcuts &amp; power tips</h2>
        <div class="flex flex-col gap-2 text-xs sm:text-sm">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span>
              <b>Search &amp; quick commands:</b> Tap the search icon in the top bar (or press <kbd class="kbd kbd-xs">/</kbd> on a keyboard) to search tasks, Bucket, notes, focus log, and run actions.
            </span>
            <button
              type="button"
              class="btn btn-outline btn-xs"
              data-testid="guide-try-search-btn"
              (click)="state.openCommandPalette()"
            >
              Open Search
            </button>
          </div>
          <div>
            <kbd class="kbd kbd-xs">N</kbd> — Quick-add a new task on Today.
          </div>
          <div>
            <b>Typed shortcuts:</b> End a new task with a day, time, length or category, like <b>Dentist Fri 3pm 30m #health</b>. Add <b>!</b> for high priority.
          </div>
          <div>
            <b>Timeline:</b> Switch the Daily plan to <b>Timeline</b> to drag tasks to a time, or select one and use the arrow keys.
          </div>
          <div>
            <b>Swipe:</b> On a phone, swipe a task right to finish it or left to move it to tomorrow.
          </div>
          <div>
            <b>Pop-out focus timer:</b> Pin the floating PiP timer on top of other windows while you work.
          </div>
          <div>
            <b>1-click summaries:</b> Copy clean Markdown summaries of your daily focus log, weekly review, or year in review for standups and journaling.
          </div>
        </div>
        <div class="pt-2 border-t border-base-300 flex justify-end">
          <a routerLink="/" class="btn btn-primary btn-sm">Back to Today →</a>
        </div>
      </div>
    </section>
  `,
})
export class GuidePageComponent {
  readonly state = inject(PlannerStateService);
}

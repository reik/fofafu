import { test, expect, type Page, type Route } from '@playwright/test';
import { loginAs } from './utils/login';

// Every Edge Function call is mocked with page.route (fofafu_vault/features/messages-two-pane.md,
// ### E2E coverage), so these specs need no seeded Supabase project. Only
// /functions/v1/ is intercepted: with real credentials, loginAs's real sign-in
// still reaches Supabase Auth untouched.

const NGUYEN = '11111111-1111-4111-8111-111111111111';
const RIVERA = '22222222-2222-4222-8222-222222222222';
const OKAFOR = '44444444-4444-4444-8444-444444444444';
const BROOKS = '55555555-5555-4555-8555-555555555555';
const PATEL = '66666666-6666-4666-8666-666666666666';
const LEE = '77777777-7777-4777-8777-777777777777';

const MD = { width: 800, height: 900 };
const LG = { width: 1280, height: 900 };
const MOBILE = { width: 390, height: 844 };

/** YYYY-MM-DD in the local zone, `days` from today (slots are floating local time). */
function localDate(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function minutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

const threads = [
  { partnerId: NGUYEN, partnerName: 'The Nguyen Family', lastMessage: 'See you Saturday', lastAt: minutesAgo(5), unreadCount: 2 },
  { partnerId: RIVERA, partnerName: 'The Rivera Family', lastMessage: 'Here is the checklist', lastAt: minutesAgo(60 * 30), unreadCount: 0 },
];

function message(id: string, partner: string, partnerName: string, mine: boolean, content: string, createdAt: string) {
  return {
    id,
    from: mine ? 'me' : partner,
    fromName: mine ? 'The Anderson Family' : partnerName,
    to: mine ? partner : 'me',
    toName: mine ? partnerName : 'The Anderson Family',
    content,
    read: true,
    createdAt,
    mine,
  };
}

function family(id: string, ownerId: string, name: string, bio: string, city: string, state: string) {
  return { id, ownerId, name, bio, kidCount: null, avatarUrl: null, isOwner: false, updatedAt: minutesAgo(60), city, state };
}

const families: Record<string, ReturnType<typeof family>> = {
  [NGUYEN]: family('f-nguyen', NGUYEN, 'The Nguyen Family', 'Weekend mornings at the park are our thing.', 'Portland', 'OR'),
  [RIVERA]: family('f-rivera', RIVERA, 'The Rivera Family', 'Two teens and a garden.', 'Salem', 'OR'),
  [OKAFOR]: family('f-okafor', OKAFOR, 'The Okafor Family', 'Bilingual home.', 'Portland', 'OR'),
};

function slot(id: string, familyId: string, date: string, startTime: string, endTime: string) {
  return { id, familyId, date, startTime, endTime, status: 'free', note: null, createdAt: minutesAgo(60), updatedAt: minutesAgo(60) };
}

const OPEN_SLOT_DATE = localDate(2);

function suggestion(f: ReturnType<typeof family>, reason: string, nextFreeSlotStart: string | null = null) {
  return { ...f, nextFreeSlotId: nextFreeSlotStart ? `s-${f.id}` : null, nextFreeSlotStart, reason };
}

/** Four rows, so the "at most 3" rule is exercised: the 4th must not render. */
const FOUR_SUGGESTIONS = [
  suggestion(families[OKAFOR]!, 'same_city'),
  suggestion(family('f-brooks', BROOKS, 'The Brooks Family', 'Respite carers.', 'Eugene', 'OR'), 'same_state'),
  suggestion(family('f-patel', PATEL, 'The Patel Family', 'Board games.', 'Boise', 'ID'), 'open_slot', `${OPEN_SLOT_DATE}T10:00:00`),
  suggestion(family('f-lee', LEE, 'The Lee Family', 'New here.', 'Reno', 'NV'), 'recent'),
];

interface MockOptions {
  threads?: typeof threads;
  suggested?: unknown[];
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

/** Mocks the message, family, playdates, community and moderation functions. Sent messages are kept per partner. */
async function mockBackend(page: Page, options: MockOptions = {}) {
  const threadList = options.threads ?? threads;
  const suggested = options.suggested ?? FOUR_SUGGESTIONS;
  const history: Record<string, ReturnType<typeof message>[]> = {
    [NGUYEN]: [
      message('n1', NGUYEN, 'The Nguyen Family', false, 'Are you free Saturday morning?', minutesAgo(10)),
      message('n2', NGUYEN, 'The Nguyen Family', true, 'See you Saturday', minutesAgo(5)),
    ],
    [RIVERA]: [message('r1', RIVERA, 'The Rivera Family', false, 'Here is the checklist', minutesAgo(60 * 30))],
  };
  const slots: Record<string, ReturnType<typeof slot>[]> = {
    [NGUYEN]: [slot('s1', 'f-nguyen', OPEN_SLOT_DATE, '10:00', '12:00')],
  };

  await page.route(/\/functions\/v1\//, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^.*\/functions\/v1/, '');

    if (path === '/message' && request.method() === 'POST') {
      const body = request.postDataJSON() as { to: string; content: string };
      const name = threadList.find((t) => t.partnerId === body.to)?.partnerName ?? 'Partner';
      const sent = message(`sent-${Date.now()}`, body.to, name, true, body.content, new Date().toISOString());
      history[body.to] = [...(history[body.to] ?? []), sent];
      return json(route, sent);
    }
    if (path === '/message/threads') return json(route, threadList);
    if (path === '/message/unread/count') return json(route, { count: 0 });
    const threadMatch = path.match(/^\/message\/threads\/([^/]+)(\/read)?$/);
    if (threadMatch) {
      const partner = threadMatch[1] ?? '';
      return threadMatch[2] ? json(route, { marked: 0 }) : json(route, history[partner] ?? []);
    }
    if (path === '/community/suggested') return json(route, suggested);
    if (path === '/family/me') return json(route, { ...family('f-anderson', 'me', 'The Anderson Family', '', 'Portland', 'OR'), isOwner: true });
    const familyMatch = path.match(/^\/family\/([^/]+)$/);
    if (familyMatch) {
      const found = families[familyMatch[1] ?? ''];
      return found ? json(route, found) : json(route, { error: 'Family not found' }, 404);
    }
    const availability = path.match(/^\/playdates\/availability\/([^/]+)$/);
    if (availability) return json(route, slots[availability[1] ?? ''] ?? []);
    return json(route, []);
  });
}

async function openMessages(page: Page, viewport: { width: number; height: number }, options?: MockOptions, path = '/messages') {
  await page.setViewportSize(viewport);
  await mockBackend(page, options);
  await loginAs(page, 'anderson@dummy.test');
  await page.goto(path);
}

const conversations = (page: Page) => page.getByRole('navigation', { name: 'Conversations' });
const pane = (page: Page, name: string) => page.getByRole('region', { name: `Conversation with ${name}` });
const history = (page: Page, name: string) => pane(page, name).getByRole('region', { name: 'Messages' });

test.describe('messages: md and wider, two panes', () => {
  test('should show the conversation list and an empty centre when none is selected', async ({ page }) => {
    await openMessages(page, MD);

    await expect(conversations(page).getByRole('link', { name: /The Nguyen Family/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Pick a conversation' })).toBeVisible();
  });

  test('should open the conversation in place, update the URL and move focus to the pane', async ({ page }) => {
    await openMessages(page, MD);

    await conversations(page).getByRole('link', { name: /The Nguyen Family/ }).click();

    await expect(page).toHaveURL(`/messages/${NGUYEN}`);
    await expect(history(page, 'The Nguyen Family').getByText('Are you free Saturday morning?')).toBeVisible();
    await expect(pane(page, 'The Nguyen Family')).toBeFocused();
    await expect(conversations(page).getByRole('link', { name: /The Nguyen Family/ })).toHaveAttribute('aria-current', 'page');
  });

  test('should keep back and forward working between conversations', async ({ page }) => {
    await openMessages(page, MD);
    await conversations(page).getByRole('link', { name: /The Nguyen Family/ }).click();
    await expect(pane(page, 'The Nguyen Family')).toBeVisible();
    await conversations(page).getByRole('link', { name: /The Rivera Family/ }).click();
    await expect(history(page, 'The Rivera Family').getByText('Here is the checklist')).toBeVisible();

    await page.goBack();

    await expect(page).toHaveURL(`/messages/${NGUYEN}`);
    await expect(history(page, 'The Nguyen Family').getByText('Are you free Saturday morning?')).toBeVisible();
  });

  test('should send a reply from the pane without leaving the page', async ({ page }) => {
    await openMessages(page, MD, undefined, `/messages/${NGUYEN}`);
    const content = `E2E reply ${Date.now()}`;

    await page.getByRole('textbox', { name: 'Message to The Nguyen Family' }).fill(content);
    await page.getByRole('button', { name: 'Send' }).click();

    await expect(history(page, 'The Nguyen Family').getByText(content)).toBeVisible();
    await expect(page).toHaveURL(`/messages/${NGUYEN}`);
  });

  test('should not show the right column between md and lg', async ({ page }) => {
    await openMessages(page, MD, undefined, `/messages/${NGUYEN}`);
    await expect(pane(page, 'The Nguyen Family')).toBeVisible();

    await expect(page.getByRole('heading', { name: 'About this family' })).toHaveCount(0);
  });

  test('should show the no-threads empty states when the viewer has no conversations', async ({ page }) => {
    await openMessages(page, MD, { threads: [] });

    await expect(conversations(page).getByText('No conversations yet.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Start your first conversation' })).toBeVisible();
  });
});

test.describe('messages: lg right column', () => {
  test('should show About this family for the selected conversation', async ({ page }) => {
    await openMessages(page, LG, undefined, `/messages/${NGUYEN}`);
    const about = page.getByRole('complementary', { name: 'About this family' });

    await expect(about.getByText('The Nguyen Family', { exact: true })).toBeVisible();
    await expect(about.getByText('Portland, OR')).toBeVisible();
    await expect(about.getByText('Weekend mornings at the park are our thing.')).toBeVisible();
    await expect(about.getByRole('link', { name: /^Request a playdate with The Nguyen Family on / })).toHaveCount(1);
    await expect(about.getByRole('link', { name: 'View family page for The Nguyen Family' })).toHaveAttribute('href', '/family/f-nguyen');
  });

  test('should list at most three families to say hi to, each with a reason and a Message action', async ({ page }) => {
    await openMessages(page, LG);
    const suggestions = page.getByRole('complementary', { name: 'Families to say hi to' });
    const weekday = new Date(`${OPEN_SLOT_DATE}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short' });

    await expect(suggestions.getByRole('listitem')).toHaveCount(3);
    await expect(suggestions.getByText('Also in Portland')).toBeVisible();
    await expect(suggestions.getByText('Also in OR')).toBeVisible();
    await expect(suggestions.getByText(`Open ${weekday} 10am`)).toBeVisible();
    await expect(suggestions.getByRole('link', { name: 'Message The Lee Family' })).toHaveCount(0);
  });

  test('should open a suggested family in the centre from its Message action', async ({ page }) => {
    await openMessages(page, LG);

    await page.getByRole('link', { name: 'Message The Okafor Family' }).click();

    await expect(page).toHaveURL(`/messages/${OKAFOR}`);
    await expect(pane(page, 'The Okafor Family')).toBeFocused();
    await expect(page.getByText('No messages yet — say hi.')).toBeVisible();
  });

  test('should not render the suggestions section at all when no family qualifies', async ({ page }) => {
    const suggestedResponse = page.waitForResponse(/\/functions\/v1\/community\/suggested/);
    await openMessages(page, LG, { suggested: [] }, `/messages/${NGUYEN}`);
    await suggestedResponse;
    await expect(page.getByRole('complementary', { name: 'About this family' }).getByText('Portland, OR')).toBeVisible();

    await expect(page.getByRole('heading', { name: 'Families to say hi to' })).toHaveCount(0);
  });
});

test.describe('messages: below md, unchanged two pages', () => {
  test('should show the list page without side rails', async ({ page }) => {
    await openMessages(page, MOBILE);

    await expect(page.getByRole('heading', { level: 1, name: 'Messages' })).toBeVisible();
    await expect(conversations(page).getByRole('link', { name: /The Nguyen Family/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Families to say hi to' })).toHaveCount(0);
  });

  test('should go from the list page to a separate thread page and back', async ({ page }) => {
    await openMessages(page, MOBILE);

    await conversations(page).getByRole('link', { name: /The Nguyen Family/ }).click();

    await expect(page).toHaveURL(`/messages/${NGUYEN}`);
    await expect(history(page, 'The Nguyen Family').getByText('Are you free Saturday morning?')).toBeVisible();
    await expect(conversations(page)).toHaveCount(0);

    await page.getByRole('link', { name: '← All messages' }).click();

    await expect(page).toHaveURL('/messages');
    await expect(conversations(page)).toBeVisible();
  });
});

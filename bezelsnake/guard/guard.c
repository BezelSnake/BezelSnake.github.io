/* SPDX-License-Identifier: GPL-3.0-only */
#include "player_bot.c"
#include "escape.c"

#define API(name) __attribute__((export_name(#name)))
#define HEADER 8
#define SNAKE_HEADER 9
#define WORDS (HEADER + SNAKE_HEADER * MAX_SNAKES + 4 * MAX_KNOTS + 3 * MAX_FOOD)
static game_data world;
static body_part knots[MAX_KNOTS];
static float packet[WORDS];
static float heading;
static bool initialized;
static int kiosk_length = 2000;

API(input) float *input(void) { return packet; }
API(max_bytes) unsigned max_bytes(void) { return sizeof(packet); }
API(aim) float aim(void) { return heading; }
API(set_kiosk) void set_kiosk(int length) {
  if (length >= 1000 && length <= 10000) kiosk_length = length;
}

static bool count_ok(float n, int limit) {
  return n >= 0 && n <= limit && n == floorf(n);
}

// The frontend sends the controlled snake first, followed by visible peers.
// Wyrm expects its own snake last in the array when initializing its memory.
API(load_snapshot) int load_snapshot(int n, double now) {
  if (n < HEADER || n > WORDS || !isfinite(now) || now < 0) return -1;
  for (int i = 0; i < n; i++)
    if (!isfinite(packet[i]) || fabsf(packet[i]) > 2e8f) return -1;
  if (!count_ok(packet[6], MAX_SNAKES) || packet[6] < 1 ||
      !count_ok(packet[7], MAX_FOOD) || packet[1] < 1 || packet[2] < 0) return -1;
  world.data.grd = packet[1];
  world.data.real_flux_grd = packet[2];
  world.data.view_xx = packet[3];
  world.data.view_yy = packet[4];
  world.score = (int)packet[5];
  const int ns = world.data.snake_count = (int)packet[6];
  const int nf = world.data.food_count = (int)packet[7];
  int at = HEADER, stored = 0;
  for (int i = 0; i < ns; i++) {
    if (at + SNAKE_HEADER > n) return -1;
    const float *row = packet + at;
    if (!count_ok(row[8], MAX_KNOTS - stored) || row[6] < .1f || row[6] > 64 ||
        row[7] < 0 || row[7] > 100) return -1;
    snake *s = &world.data.snakes[i ? i - 1 : ns - 1];
    *s = (snake){.id=i, .xx=row[0], .yy=row[1], .fx=row[2], .fy=row[3],
      .ang=row[4], .ehang=row[5], .sc=row[6], .sp=row[7],
      .count=(int)row[8], .pts=knots + stored};
    at += SNAKE_HEADER;
    if (at + 4 * s->count > n) return -1;
    double old_x=s->xx+s->fx, old_y=s->yy+s->fy, arc=0;
    for (int j = 0; j < s->count; j++, at += 4) {
      // Bound pathological synthetic polylines while retaining the arena's range.
      if (fabsf(packet[at] - s->xx) > 131072 || fabsf(packet[at+1] - s->yy) > 131072 ||
          fabsf(packet[at+2]) > 65536 || fabsf(packet[at+3]) > 65536) return -1;
      knots[stored++] = (body_part){packet[at], packet[at+1], packet[at+2], packet[at+3], false};
      if (i==0) {
        // The coil solver walks the arc in body widths. Bound that work
        // even if a corrupt snapshot zigzags across the whole map.
        double x=packet[at]+packet[at+2], y=packet[at+1]+packet[at+3];
        if (j) arc+=hypot(x-old_x,y-old_y);
        old_x=x; old_y=y;
      }
    }
    if (i==0 && arc+hypot(old_x-s->xx-s->fx,old_y-s->yy-s->fy) >
        MAX_BODY_PTS*ntl_width(s->sc)) return -1;
  }
  if (at + nf * 3 != n) return -1;
  for (int i = 0; i < nf; i++, at += 3) {
    if (packet[at+2] <= 0 || packet[at+2] > 2048) return -1;
    world.data.foods[i] = (food){packet[at], packet[at+1], packet[at+2], false};
  }
  return 0;
}

API(decide) int decide(int n, double now) {
  if (load_snapshot(n, now) < 0) return -1;
  if (!initialized) { B.id = -1; B.dir = 1; initialized = true; }
  B.de = 12;
  ring_guard = 1;
  tick_ms = (uint64_t)now;
  think(&world, kiosk_length);
  if (B.state == BOT_GROW && B.len_score >= kiosk_length) B.state = BOT_TOCIRCLE;
  protect_path(&world);
  double dx = B.goal.x - B.hx, dy = B.goal.y - B.hy;
  if (!isfinite(dx) || !isfinite(dy)) return -1;
  heading = dx || dy ? atan2(dy, dx) : B.ang;
  return B.state + (B.boost ? 4 : 0);
}

/* SPDX-License-Identifier: GPL-3.0-only
 * Wyrm movement, copyright (c) 2026 OM Rajput and original Vlither authors.
 * From disis-om/wyrm-android at d7577c06bb725b9877712ecc0c3d45f9a2405df3,
 * the shared engine used by the Wyrm Desktop build. Upstream source ranges
 * accompany each excerpt. Browser adapters own memory, packet bounds, SDL
 * input translation and WebGL output. See ../Wyrm-{COPYRIGHT,LICENSE}.txt.
 */
#include <math.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#ifdef __wasm__
#define API(name) __attribute__((export_name(#name)))
#elif defined(_WIN32)
#define API(name) __declspec(dllexport)
#else
#define API(name) __attribute__((visibility("default")))
#endif
#define MAX_KNOTS 32768
#define MAX_BEADS 20000
#define MAX_PACKET 131072

/* Wyrm constants.h, lines 29–30. */
#define PI2 6.2831853f
#define PI 3.1415926f

/* Wyrm constants.h, lines 44–52. */
#define GD_EEZ 53
#define GD_AFC 26
#define GD_VFC 62
#define GD_SMUC 100
#define GD_SMUC_M3 (GD_SMUC - 3)
#define GD_A64K (65536.0f / PI2)
#define GD_K64A (PI2 / 65536.0f)
#define GD_NSEP 4.5f

/* Wyrm game/body_part.h, lines 8–32. */
typedef struct body_part {
  float fxs[GD_EEZ];
  float fys[GD_EEZ];
  float fltns[GD_EEZ];
  float fsmus[GD_EEZ];

  int fpos;
  int ftg;

  float xx;
  float yy;
  float fx;
  float fy;
  float ebx;
  float eby;
  float fltn;
  float fsmu;
  float ltn;
  float iang;
  float da;
  float smu;

  bool iiv;
  bool dying;
} body_part;

/* Wyrm game/gpt.h, lines 4–10. */
typedef struct gpt {
  float xx;
  float yy;
  float d;
  float ox;
  float oy;
} gpt;

typedef struct {
  float xx, yy, chl, sp, tsp, sfr, sc, spang, scang, ssp, fsp, msp;
  float ang, wang, eang, ehang, wehang, rex, rey, msl, tl, cfl, fam, sep, wsep;
  float fx, fy, fchl, fl, fa, alive_amt, dead_amt;
  float fxs[GD_EEZ], fys[GD_EEZ], fchls[GD_EEZ], fls[GD_EEZ], fas[GD_AFC];
  int dir, edir, sct, cv, fpos, ftg, fapos, fatg, flpos, fltg, iiv;
  bool dead, cusk;
  body_part *pts;
  int count, capacity;
  gpt *gptz;
} snake;
typedef struct {
  struct {
    float mamu, cst, default_msl, spangdv, nsp1, nsp2, nsp3, vfr, lag_mult, etm;
    bool limit_prediction;
    int vfrb, protocol_version, fvpos, fvtg, kd_l_frb, kd_r_frb;
    float ctm, lkstm, view_xx, view_yy, ovxx, ovyy, fvx, fvy;
    bool follow_view;
    float smus[GD_SMUC], xfas[GD_EEZ], afas[GD_AFC], vfas[GD_VFC];
    float fvxs[GD_VFC], fvys[GD_VFC], p12[250];
    float bpx1, bpx2, bpy1, bpy2;
  } data;
} game_data;
static game_data world;
static game_data *const gdata = &world;
static uint8_t packet[MAX_PACKET];
static gpt beads[MAX_BEADS]; /* Shared scratch, copied by the renderer before
                                drawing the next snake. */
static float frame_count, wyrm_air_zoom, look_lav, look_lav_d;
static bool ntl_mode;
static double ntl_frames, ntl_lag;
static int last_x, last_y, last_heading;
static float last_aim_ms;
static int aim_interval_ms = 34;
API(set_aim_interval) void set_aim_interval(int ms) {
  aim_interval_ms = (ms == 7 || ms == 16) ? ms : 34;
}
static bool want_heading;
static struct {
  float joystick_axis[2];
  bool aim_valid;
} mouse_state;
static bool reserve_knot(snake *o, int count) {
  if (count <= o->capacity)
    return true;
  if (count > MAX_KNOTS)
    return false;
  int cap = o->capacity * 2;
  if (cap < count)
    cap = count;
  if (cap > MAX_KNOTS)
    cap = MAX_KNOTS;
  body_part *next = realloc(o->pts, (size_t)cap * sizeof(*next));
  if (!next)
    return false;
  o->pts = next;
  o->capacity = cap;
  return true;
}
static void remove_knot(snake *o, int j) {
  --o->count;
  memmove(o->pts + j, o->pts + j + 1, (size_t)(o->count - j) * sizeof(*o->pts));
}
API(packet_buffer) uint8_t *packet_buffer(void) { return packet; }
API(bead_buffer) gpt *bead_buffer(void) { return beads; }
API(destroy_snake) void destroy_snake(snake *o) {
  if (o) {
    free(o->pts);
    free(o);
  }
}

/* Wyrm network/arena_protocol.h, lines 27–120. */
enum {
  ARENA_EYES_BACK_MS = 33,
  ARENA_TURN_MS = 150,
  ARENA_BOOST_MS = 50,
  ARENA_PING_MS = 250,
  ARENA_LAG_MS = 750,
  ARENA_RETRY_MS = 3333,
  ARENA_CONNECT_TIMEOUT_MS = 5000,
  ARENA_DEATH_WAIT_MS = 1600
};

typedef struct arena_reader {
  const uint8_t *bytes;
  size_t size, pos;
  bool ok;
} arena_reader;

static inline uint32_t arena_read(arena_reader *r, unsigned width) {
  if (!r->ok || width > 4 || r->pos > r->size || width > r->size - r->pos) {
    r->ok = false;
    return 0;
  }
  uint32_t v = 0;
  while (width--)
    v = (v << 8) | r->bytes[r->pos++];
  return v;
}

static inline float arena_lag_step(float value, bool lagging) {
  return lagging ? fmaxf(.2f, value * .85f) : fminf(1, value + .05f);
}

typedef struct arena_turn {
  int id, dir;
  float ang, wang, speed;
  bool own;
} arena_turn;

static inline bool arena_decode_turn(const uint8_t *a, size_t len, int version,
                                     arena_turn *t) {
  if (!a || len < 2)
    return false;
  char cmd = (char)a[0];
  if (!strchr("eE345d7", cmd) || cmd == 0)
    return false;
  arena_reader r = {a, len, 1, true};
  *t = (arena_turn){.id = -1, .dir = -1, .ang = -1, .wang = -1, .speed = -1};
  t->own = version >= 14 && (cmd == 'd' || cmd == '7' || len <= 3);
  if (!t->own)
    t->id = (int)arena_read(&r, 2);
  const float tau = 6.2831853071795864769f;
  if (version >= 6) {
    if (len == 6) {
      t->dir = cmd == 'e' ? 1 : 2;
      t->ang = arena_read(&r, 1) * tau / 256;
      t->wang = arena_read(&r, 1) * tau / 256;
      t->speed = arena_read(&r, 1) / 18.0f;
    } else if (len == 5 || (version >= 14 && len == 3)) {
      if (cmd == 'e') {
        t->ang = arena_read(&r, 1) * tau / 256;
        t->speed = arena_read(&r, 1) / 18.0f;
      } else if (cmd == 'E' || cmd == '4') {
        t->dir = cmd == 'E' ? 1 : 2;
        t->wang = arena_read(&r, 1) * tau / 256;
        t->speed = arena_read(&r, 1) / 18.0f;
      } else if (cmd == '3' || cmd == '5') {
        t->dir = cmd == '3' ? 1 : 2;
        t->ang = arena_read(&r, 1) * tau / 256;
        t->wang = arena_read(&r, 1) * tau / 256;
      }
    } else if (len == 4 || (version >= 14 && len == 2)) {
      if (cmd == 'e')
        t->ang = arena_read(&r, 1) * tau / 256;
      else if (cmd == 'E' || cmd == '4') {
        t->dir = cmd == 'E' ? 1 : 2;
        t->wang = arena_read(&r, 1) * tau / 256;
      } else if (cmd == '3')
        t->speed = arena_read(&r, 1) / 18.0f;
      else if (version >= 14 && (cmd == 'd' || cmd == '7')) {
        t->dir = cmd == 'd' ? 1 : 2;
        t->ang = arena_read(&r, 1) * tau / 256;
        t->wang = arena_read(&r, 1) * tau / 256;
        t->speed = arena_read(&r, 1) / 18.0f;
      }
    }
  } else if (version >= 3) {
    if (cmd != '3' && (len == 8 || len == 7 || len == 6 || len == 5))
      t->dir = cmd == 'e' ? 1 : 2;
    if (len == 8 || len == 7 || (len == 5 && cmd == '3') ||
        (len == 6 && cmd == '3'))
      t->ang = arena_read(&r, 2) * tau / 65535;
    if (len == 8 || len == 7 || (len == 5 && cmd != '3') ||
        (len == 6 && cmd != '3'))
      t->wang = arena_read(&r, 2) * tau / 65535;
    if (len == 8 || len == 6 || len == 4)
      t->speed = arena_read(&r, 1) / 18.0f;
  } else {
    size_t d = len - 1;
    if (d == 11 || d == 8 || d == 9 || d == 6)
      t->dir = (int)arena_read(&r, 1) - 48;
    if (d == 11 || d == 7 || d == 9 || d == 5)
      t->ang = arena_read(&r, 3) * tau / 16777215;
    if (d == 11 || d == 8 || d == 9 || d == 6)
      t->wang = arena_read(&r, 3) * tau / 16777215;
    if (d == 11 || d == 7 || d == 8 || d == 4)
      t->speed = arena_read(&r, 2) / 1000.0f;
  }
  return r.ok && r.pos == len;
}

/* Wyrm game/game_data.c, lines 139–151. */
void recalc_sep_mults(game_data *gdata) {
  int n = 0;
  int k = 3;
  float mv = 0;
  for (int i = 0; i < GD_SMUC; i++)
    if (i < k)
      gdata->data.smus[i] = 1;
    else {
      n++;
      if (n <= 4)
        mv = gdata->data.cst * n / 4.0f;
      gdata->data.smus[i] = 1.0f - mv;
    }
}

/* Wyrm network/callback.c, lines 88–100. */
void snl(game_data *gdata, snake *o) {
  float orl = o->tl;
  o->tl = o->sct + fminf(1, o->fam);
  float d = o->tl - orl;
  int k = o->flpos;
  for (int j = 0; j < GD_EEZ; j++) {
    o->fls[k] -= d * gdata->data.xfas[j];
    k++;
    if (k >= GD_EEZ)
      k = 0;
  }
  o->fl = o->fls[o->flpos];
  o->fltg = GD_EEZ;
}

API(configure)
void configure(int protocol, float msl, float turn, float speed_div, float base,
               float per_scale, float max_speed, float compression) {
  world = (game_data){0};
  world.data.protocol_version = protocol;
  world.data.default_msl = msl;
  world.data.mamu = turn;
  world.data.spangdv = speed_div > 0 ? speed_div : 4.8f;
  world.data.nsp1 = base;
  world.data.nsp2 = per_scale;
  world.data.nsp3 = max_speed;
  world.data.cst = fminf(.9999f, fmaxf(0, compression));
  world.data.follow_view = true;
  world.data.lag_mult = 1;
  frame_count = 0;
  ntl_mode = false;
  ntl_frames = 0;
  ntl_lag = 1;
  wyrm_air_zoom = 1;
  look_lav = 0;
  look_lav_d = 75;
  world.data.lkstm = -1000;
  last_x = last_y = 0;
  last_heading = -1;
  last_aim_ms = -1000;
  want_heading = true;
  recalc_sep_mults(gdata);

  /* Wyrm game/game_data.c, lines 643–665. */
  for (int i = 0; i < GD_EEZ; i++) {
    float j = .5 * (1 - cosf(PI * (GD_EEZ - 1 - i) / (float)(GD_EEZ - 1)));
    gdata->data.xfas[i] = j;
  }

  for (int i = 0; i < GD_AFC; i++) {
    float j = .5 * (1 - cosf(PI * (GD_AFC - 1 - i) / (float)(GD_AFC - 1)));
    gdata->data.afas[i] = j;
  }

  for (int i = 0; i < GD_VFC; i++) {
    float j = .5 * (1 - cosf(PI * (GD_VFC - 1 - i) / (float)(GD_VFC - 1)));
    j += (.5 * (1 - cosf(PI * j)) - j) * .5;
    gdata->data.vfas[i] = j;
    gdata->data.fvxs[i] = 0;
    gdata->data.fvys[i] = 0;
  }

  float j = 0;
  for (int i = 0; i < 250; i++) {
    gdata->data.p12[i] = j;
    j += (1 - j) * .12;
  }
}

API(start_frame) float start_frame(double elapsed, int lagging) {
  /* The browser steps on both paint and timer callbacks. Display-period
     snapping would repay timer jitter as extra movement on later frames. */
  float vfr = (float)(elapsed / 8.0);
  gdata->data.lag_mult = arena_lag_step(gdata->data.lag_mult, lagging);
  vfr = fminf(5, fmaxf(0, vfr)) * gdata->data.lag_mult;
  float prior = frame_count;
  frame_count += vfr;
  gdata->data.vfrb = (int)(floorf(frame_count) - floorf(prior));
  gdata->data.vfr = vfr;
  return vfr;
}
API(frame_ticks) int frame_ticks(void) { return world.data.vfrb; }
/* NTL 9.79 advances the simulation from the raw animation callback clock.
   Keep its fractional tick phase in double precision as in the JS client. */
API(start_ntl_frame) float start_ntl_frame(double elapsed, int lagging) {
  ntl_mode = true;
  ntl_lag = lagging ? fmax(.2, ntl_lag * .85) : fmin(1, ntl_lag + .05);
  double step = fmin(5, fmax(0, elapsed / 8)) * ntl_lag;
  double prior = ntl_frames;
  ntl_frames += step;
  world.data.vfrb = (int)(floor(ntl_frames) - floor(prior));
  world.data.vfr = (float)step;
  world.data.lag_mult = (float)ntl_lag;
  return world.data.vfr;
}
API(spawn_snake) snake *spawn_snake(int alen, int trail_offset, int custom) {
  if (alen > MAX_PACKET || trail_offset < 25 || trail_offset > alen - 6 ||
      (alen - trail_offset - 6) % 2)
    return NULL;
  int count = 1 + (alen - trail_offset - 6) / 2;
  snake o = {0};
  if (!reserve_knot(&o, count))
    return NULL;
  uint8_t *a = packet;
  int m = 5;

  /* Wyrm network/callback.c, lines 927–944. */
  float ang = (a[m] << 16 | a[m + 1] << 8 | a[m + 2]) * 2 * PI / 16777215.0f;
  m += 3;
  m++;
  float wang = (a[m] << 16 | a[m + 1] << 8 | a[m + 2]) * 2 * PI / 16777215.0f;
  m += 3;
  float speed = (a[m] << 8 | a[m + 1]) / 1E3;
  m += 2;
  float fam = (a[m] << 16 | a[m + 1] << 8 | a[m + 2]) / 16777215.0f;
  m += 3;
  int cv = a[m];
  m++;
  float snx = (a[m] << 16 | a[m + 1] << 8 | a[m + 2]) / 5.0f;
  m += 3;
  float sny = (a[m] << 16 | a[m + 1] << 8 | a[m + 2]) / 5.0f;
  m += 3;

  o.xx = snx;
  o.yy = sny;
  o.cv = cv;
  o.cusk = custom;
  /* callback.c initializes tl before it assigns the server's fam. snl()
     then eases the initial fractional length in like any later growth. */
  o.sct = count;
  o.tl = count;
  o.cfl = o.tl - .6;
  float msl = gdata->data.default_msl, xx = 0, yy = 0, lx = 0, ly = 0;
  int alen_m2 = alen - 2;
  bool fp = false;
  body_part *pts = o.pts;
  m = trail_offset;

  /* Wyrm network/callback.c, lines 1003–1052. */
  body_part po = {0};

  while (m < alen) {
    lx = xx;
    ly = yy;
    if (!fp) {
      // tail
      xx = (a[m] << 16 | a[m + 1] << 8 | a[m + 2]) / 5.0f;
      m += 3;
      yy = (a[m] << 16 | a[m + 1] << 8 | a[m + 2]) / 5.0f;
      m += 3;
      lx = xx;
      ly = yy;
      fp = true;
    } else if (m == alen_m2 && gdata->data.protocol_version >= 15) {
      // head
      float iang = a[m] << 8 | a[m + 1];
      po.iang = iang;
      m += 2;
      float ang = iang * GD_K64A;
      xx += cosf(ang) * gdata->data.default_msl;
      yy += sinf(ang) * gdata->data.default_msl;
    } else {
      // body
      xx += (a[m] - 127) / 2.0f;
      m++;
      yy += (a[m] - 127) / 2.0f;
      m++;
    }

    po.smu = 1;
    po.xx = xx;
    po.yy = yy;
    po.ltn = 1;
    po.ebx = xx - lx;
    po.eby = yy - ly;

    pts[o.count++] = po;
  }

  int j = 0;
  int pts_len = o.count;
  float k = 1;
  for (int i = pts_len - 1; i >= 0; i--) {
    if (j < GD_SMUC_M3) {
      k = gdata->data.smus[j];
      j++;
    }
    pts[i].smu = k;
  }

  /* Wyrm network/callback.c, lines 1163–1184. */
  o.sc = 1;
  o.ssp = gdata->data.nsp1 + gdata->data.nsp2 * o.sc;
  o.fsp = o.ssp + .1;
  o.msp = gdata->data.nsp3;
  o.ehang = ang;
  o.wehang = ang;
  o.msl = msl;
  o.ang = ang;
  o.eang = o.wang = wang;
  o.sp = speed;
  o.tsp = ntl_mode ? 0 : speed;
  o.spang = o.sp / gdata->data.spangdv;
  if (o.spang > 1)
    o.spang = 1;
  o.fam = fam;
  o.sc = fminf(6, 1 + (o.sct - 2) / 106.0f);
  o.scang = .13 + .87 * powf((7 - o.sc) / 6.0f, 2);
  o.ssp = gdata->data.nsp1 + gdata->data.nsp2 * o.sc;
  o.fsp = o.ssp + .1;
  o.wsep = 6 * o.sc;
  float mwsep = GD_NSEP / 1;
  if (o.wsep < mwsep)
    o.wsep = mwsep;
  o.sep = o.wsep;
  snl(gdata, &o);

  snake *result = malloc(sizeof(o));
  if (!result) {
    free(o.pts);
    return NULL;
  }
  *result = o;
  return result;
}

/* Packet views include BezelSnake's two-byte timestamp prefix. */
static arena_turn update;
API(turn_id) int turn_id(int bytes, int own_id) {
  if (bytes < 4 || bytes > 8 ||
      !arena_decode_turn(packet + 2, bytes - 2, world.data.protocol_version,
                         &update))
    return -1;
  return update.own ? own_id : update.id;
}
API(turn_wanted) float turn_wanted(void) { return update.wang; }
API(apply_turn) int apply_turn(snake *o, int is_my_snake) {
  if (o->dead)
    return 0;

  /* Wyrm network/callback.c, lines 1222–1237. */
  int dir = update.dir;
  float ang = update.ang, wang = update.wang, speed = update.speed;

  if (dir != -1)
    o->dir = dir;
  if (ang != -1) {
    float da = fmodf(ang - o->ang, PI2);
    if (da < 0)
      da += PI2;
    if (da > PI)
      da -= PI2;
    int k = o->fapos;
    for (int j = 0; j < GD_AFC; j++) {
      o->fas[k] -= da * gdata->data.afas[j];
      k++;
      if (k >= GD_AFC)
        k = 0;
    }
    o->fatg = GD_AFC;
    o->ang = ang;

    /* Wyrm network/callback.c, lines 1243–1252. */
  }
  if (wang != -1) {
    o->wang = wang;
    if (!is_my_snake)
      o->eang = wang;
  }
  if (speed != -1) {
    o->sp = speed;
    o->spang = o->sp / gdata->data.spangdv;
    if (o->spang > 1)
      o->spang = 1;
  }

  return ang != -1 || wang != -1;
}

API(resize_snake) void resize_snake(snake *o, float fullness, int shrink) {
  o->fam = fullness;
  if (shrink) {

    /* Wyrm network/callback.c, lines 1273–1286. */
    int pts_len = o->count;
    for (int j = 0; j < pts_len; j++)
      if (!o->pts[j].dying) {
        o->pts[j].dying = true;
        o->sct--;
        o->sc = fminf(6, 1 + (o->sct - 2) / 106.0f);
        o->scang = .13 + .87 * powf((7 - o->sc) / 6.0f, 2);
        o->ssp = gdata->data.nsp1 + gdata->data.nsp2 * o->sc;
        o->fsp = o->ssp + .1;
        o->wsep = 6 * o->sc;
        float mwsep = GD_NSEP / 1;
        if (o->wsep < mwsep)
          o->wsep = mwsep;
        break;
      }
  }
  snl(gdata, o);
}

API(move_snake) int move_snake(snake *o, int bytes, int offset, int own) {
  if (o->dead || !o->count || bytes < 3 || bytes > 14 ||
      (offset != 3 && offset != 5))
    return 0;
  const uint8_t *a = packet;
  int m = offset, dlen = bytes - 3;
  char cmd = a[2];
  bool adding_only = cmd == 'n' || cmd == 'N' || cmd == '+';
  int payload = bytes - offset - (adding_only ? 3 : 0);
  int modern = world.data.protocol_version >= 15;
  if (cmd == '+' || cmd == '=') {
    if (!modern || payload != 6)
      return 0;
  } else if (cmd == 'n' || cmd == 'g' || cmd == 'G' || cmd == 'N') {
    if (modern ? (payload != 0 && payload != 2)
               : payload != (cmd == 'g' || cmd == 'n' ? 4 : 2))
      return 0;
  } else
    return 0;
  if (!reserve_knot(o, o->count + 1))
    return 0;
  bool is_my_snake = own;

  /* Wyrm network/callback.c, lines 1315–1527. */
  if (adding_only)
    o->sct++;
  else {
    int pts_len = o->count;
    for (int j = 0; j < pts_len; j++)
      if (!o->pts[j].dying) {
        o->pts[j].dying = true;
        break;
      }
  }

  int pts_len = o->count;
  int lpo_i = pts_len - 1;
  float dx, dy, ox, oy, xx, yy;
  float dltn;
  float dsmu;
  float osmu;
  float d;
  body_part tmppo = {0};
  body_part *po = &tmppo;
  float msl = o->msl;
  if (gdata->data.protocol_version < 15) {
    if (gdata->data.protocol_version < 3) {
      xx = (a[m] << 16 | a[m + 1] << 8 | a[m + 2]) / 5.0f;
      m += 3;
      yy = (a[m] << 16 | a[m + 1] << 8 | a[m + 2]) / 5.0f;
      m += 3;
    } else if (cmd == 'g' || cmd == 'n') {
      xx = a[m] << 8 | a[m + 1];
      m += 2;
      yy = a[m] << 8 | a[m + 1];
      m += 2;
    } else {
      xx = o->pts[lpo_i].xx + a[m++] - 128;
      yy = o->pts[lpo_i].yy + a[m++] - 128;
    }
  } else if (cmd == '+' || cmd == '=') {
    float iang = a[m] << 8 | a[m + 1];
    po->iang = iang;
    m += 2;
    xx = a[m] << 8 | a[m + 1];
    m += 2;
    yy = a[m] << 8 | a[m + 1];
    m += 2;
  } else {
    float iang;
    if ((cmd == 'G' && dlen == 2) || (cmd == 'N' && dlen == 5) ||
        (cmd == 'g' && dlen == 4) || (cmd == 'n' && dlen == 7)) {
      iang = a[m] << 8 | a[m + 1];
      m += 2;
    } else
      iang = o->pts[lpo_i].iang;

    po->iang = iang;
    float ang = iang * GD_K64A;
    xx = o->pts[lpo_i].xx + cosf(ang) * msl;
    yy = o->pts[lpo_i].yy + sinf(ang) * msl;
  }

  if (adding_only) {
    o->fam = (a[m] << 16 | a[m + 1] << 8 | a[m + 2]) / 16777215.0f;
    m += 3;
  }

  po->fpos = 0;
  po->ftg = 0;
  po->smu = 1;
  po->fsmu = 0;
  po->xx = xx;
  po->yy = yy;
  po->fx = 0;
  po->fy = 0;
  po->fltn = 0;
  po->da = 0;
  po->ltn = sqrtf(powf(po->xx - o->pts[lpo_i].xx, 2) +
                  powf(po->yy - o->pts[lpo_i].yy, 2)) /
            msl;
  po->ebx = po->xx - o->pts[lpo_i].xx;
  po->eby = po->yy - o->pts[lpo_i].yy;

  o->pts[o->count++] = *po;
  po = o->pts + (o->count - 1);

  if (o->iiv) {
    float hx = o->xx + o->fx;
    float hy = o->yy + o->fy;
    dx = hx - (o->pts[lpo_i].xx + o->pts[lpo_i].fx);
    dy = hy - (o->pts[lpo_i].yy + o->pts[lpo_i].fy);
    d = sqrtf(dx * dx + dy * dy);

    if (d > 1) {
      dx /= d;
      dy /= d;
    }
    float d2 = po->ltn * msl;
    float d3 = 0;
    if (d < msl)
      d3 = d;
    else
      d3 = d2;
    ox = o->pts[lpo_i].xx + o->pts[lpo_i].fx + dx * d3;
    oy = o->pts[lpo_i].yy + o->pts[lpo_i].fy + dy * d3;
    dltn = d2 > 0 ? 1 - d3 / d2 : 0; /* coincident server knots */
    dx = po->xx - ox;
    dy = po->yy - oy;
    int k = po->fpos;
    for (int j = 0; j < GD_EEZ; j++) {
      po->fxs[k] -= dx * gdata->data.xfas[j];
      po->fys[k] -= dy * gdata->data.xfas[j];
      po->fltns[k] -= dltn * gdata->data.xfas[j];
      k++;
      if (k >= GD_EEZ)
        k = 0;
    }
    po->fx = po->fxs[po->fpos];
    po->fy = po->fys[po->fpos];
    po->fltn = po->fltns[po->fpos];
    po->fsmu = po->fsmus[po->fpos];
    po->ftg = GD_EEZ;
  }
  int n2 = 3;
  pts_len = o->count;
  int k = pts_len - 3;
  int lmpo_i;
  int mpo_i;

  if (k >= 1) {
    lmpo_i = k;
    int n = 0;
    float mv = 0;
    dsmu = 0;
    for (int m = k - 1; m >= 0; m--) {
      mpo_i = m;
      n++;
      ox = o->pts[mpo_i].xx;
      oy = o->pts[mpo_i].yy;
      osmu = o->pts[mpo_i].smu;
      if (n <= 4)
        mv = gdata->data.cst * n / 4.0f;
      o->pts[mpo_i].xx += (o->pts[lmpo_i].xx - o->pts[mpo_i].xx) * mv;
      o->pts[mpo_i].yy += (o->pts[lmpo_i].yy - o->pts[mpo_i].yy) * mv;
      if (o->pts[mpo_i].smu != gdata->data.smus[n2]) {
        osmu = o->pts[mpo_i].smu;
        o->pts[mpo_i].smu = gdata->data.smus[n2];
        dsmu = o->pts[mpo_i].smu - osmu;
      } else
        dsmu = 0;
      if (n2 < GD_SMUC_M3)
        n2++;
      if (o->iiv) {
        dx = o->pts[mpo_i].xx - ox;
        dy = o->pts[mpo_i].yy - oy;
        k = o->pts[mpo_i].fpos;
        for (int j = 0; j < GD_EEZ; j++) {
          o->pts[mpo_i].fxs[k] -= dx * gdata->data.xfas[j];
          o->pts[mpo_i].fys[k] -= dy * gdata->data.xfas[j];
          o->pts[mpo_i].fsmus[k] -= dsmu * gdata->data.xfas[j];
          k++;
          if (k >= GD_EEZ)
            k = 0;
        }
        o->pts[mpo_i].fx = o->pts[mpo_i].fxs[o->pts[mpo_i].fpos];
        o->pts[mpo_i].fy = o->pts[mpo_i].fys[o->pts[mpo_i].fpos];
        o->pts[mpo_i].fsmu = o->pts[mpo_i].fsmus[o->pts[mpo_i].fpos];
        o->pts[mpo_i].ftg = GD_EEZ;
      }
      lmpo_i = mpo_i;
    }
  }
  o->sc = fminf(6, 1 + (o->sct - 2) / 106.0f);
  o->scang = .13 + .87 * powf((7 - o->sc) / 6.0f, 2);
  o->ssp = gdata->data.nsp1 + gdata->data.nsp2 * o->sc;
  o->fsp = o->ssp + .1;
  o->wsep = 6 * o->sc;
  float mwsep = GD_NSEP / 1;
  if (o->wsep < mwsep)
    o->wsep = mwsep;
  if (adding_only)
    snl(gdata, o);
  if (is_my_snake) {
    gdata->data.ovxx = o->xx + o->fx;
    gdata->data.ovyy = o->yy + o->fy;
  }

  float csp = o->sp * (gdata->data.etm / 8.0f) / 4.0f;
  csp *= gdata->data.lag_mult;
  float ochl = o->chl - 1;
  o->chl = csp / o->msl;
  dx = xx - o->xx;
  dy = yy - o->yy;
  float dchl = o->chl - ochl;
  o->xx = xx;
  o->yy = yy;
  k = o->fpos;
  for (int j = 0; j < GD_EEZ; j++) {
    o->fxs[k] -= dx * gdata->data.xfas[j];
    o->fys[k] -= dy * gdata->data.xfas[j];
    o->fchls[k] -= dchl * gdata->data.xfas[j];
    k++;
    if (k >= GD_EEZ)
      k = 0;
  }
  o->fx = o->fxs[o->fpos];
  o->fy = o->fys[o->fpos];
  o->fchl = o->fchls[o->fpos];
  o->ftg = GD_EEZ;
  if (is_my_snake) {
    if (gdata->data.follow_view) {
      gdata->data.view_xx = o->xx + o->fx;
      gdata->data.view_yy = o->yy + o->fy;
    }
    float dx = gdata->data.view_xx - gdata->data.ovxx;
    float dy = gdata->data.view_yy - gdata->data.ovyy;
    k = gdata->data.fvpos;
    for (int j = 0; j < GD_VFC; j++) {
      gdata->data.fvxs[k] -= dx * gdata->data.vfas[j];
      gdata->data.fvys[k] -= dy * gdata->data.vfas[j];
      k++;
      if (k >= GD_VFC)
        k = 0;
    }
    gdata->data.fvtg = GD_VFC;
  }

  return 1;
}

/* Wyrm game/wyrm_extras.c, lines 116–118. */
bool air_looks_on(const snake *o) {
  return o && !o->cusk && o->cv >= 0 && o->cv < 66;
}

/* Wyrm game/wyrm_extras.c, lines 127–132. */
float air_looks_pma(const snake *o) {
  if (!air_looks_on(o))
    return 2.3f;
  if (o->cv == 27)
    return 4.0f;
  if (o->cv == 41)
    return 3.0f;
  return 2.3f;
}

/* Wyrm game/wyrm_extras.c, lines 140–142. */
float air_looks_density(const snake *o) {
  return air_looks_on(o) && o->cv == 60 ? 2.0f : 1.0f;
}

API(kill_snake) void kill_snake(snake *o, int own) {
  o->dead = true;
  o->dead_amt = 0;
  o->edir = 0;
  if (own)
    world.data.follow_view = false;
}
API(limit_knot_prediction) void limit_knot_prediction(int enabled) {
  world.data.limit_prediction = enabled != 0;
}

API(step_snake) int step_snake(snake *o, float gaze, int local_eyes) {
  o->eang = gaze;

  /* Wyrm game/oef.c, lines 248–407. */
  float mang = gdata->data.mamu * gdata->data.vfr * o->scang * o->spang;
  float csp = o->sp * gdata->data.vfr / 4.0f;
  if (csp > o->msl)
    csp = o->msl;
  // On Audi's arena a late knot can follow a long gap. The server advances
  // one segment per knot. Keep extrapolation within its next segment.
  if (world.data.limit_prediction)
    csp = fminf(csp, fmaxf(0, (1.0f - o->chl) * o->msl));
  if (o->sep != o->wsep) {
    if (o->sep < o->wsep) {
      o->sep += 0.002f * gdata->data.vfr;
      if (o->sep >= o->wsep)
        o->sep = o->wsep;
    } else if (o->sep > o->wsep) {
      o->sep -= 0.002f * gdata->data.vfr;
      if (o->sep <= o->wsep)
        o->sep = o->wsep;
    }
  }
  if (!o->dead) {
    /* Slither.txt uses asymmetric per-frame convergence here, including the
       tiny epsilon which guarantees that the value reaches its target.
       `tsp` drives boost presentation; head displacement still continues to use
       authoritative `sp` below. */
    if (ntl_mode) {
      float delta = .3f * world.data.vfr;
      o->tsp += fminf(delta, fmaxf(-delta, o->sp - o->tsp));
    } else if (o->tsp != o->sp) {
      if (o->tsp < o->sp) {
        o->tsp += (o->sp - o->tsp) * .1f;
        o->tsp += 1e-4f;
        if (o->tsp > o->sp)
          o->tsp = o->sp;
      } else {
        o->tsp += (o->sp - o->tsp) * .3f;
        o->tsp -= 1e-4f;
        if (o->tsp < o->sp)
          o->tsp = o->sp;
      }
    }

    if (o->tsp > o->fsp)
      o->sfr += (o->tsp - o->fsp) * gdata->data.vfr * .021;
    if (o->fltg > 0) {
      int k = gdata->data.vfrb;
      if (k > o->fltg)
        k = o->fltg;
      o->fltg -= k;
      for (int qq = 0; qq < k; qq++) {
        o->fl = o->fls[o->flpos];
        o->fls[o->flpos] = 0;
        o->flpos++;
        if (o->flpos >= GD_EEZ)
          o->flpos = 0;
      }
    } else if (o->fltg == 0) {
      o->fltg = -1;
      o->fl = 0;
    }
    o->cfl = o->tl + o->fl - .6;
  }
  if (o->dir == 1) {
    o->ang -= mang;
    if (o->ang < 0 || o->ang >= PI2)
      o->ang = fmodf(o->ang, PI2);
    if (o->ang < 0)
      o->ang += PI2;
    float vang = fmodf(o->wang - o->ang, PI2);
    if (vang < 0)
      vang += PI2;
    if (vang > PI)
      vang -= PI2;
    if (vang > 0) {
      o->ang = o->wang;
      o->dir = 0;
    }
  } else if (o->dir == 2) {
    o->ang += mang;
    if (o->ang < 0 || o->ang >= PI2)
      o->ang = fmodf(o->ang, PI2);
    if (o->ang < 0)
      o->ang += PI2;
    float vang = fmodf(o->wang - o->ang, PI2);
    if (vang < 0)
      vang += PI2;
    if (vang > PI)
      vang -= PI2;
    if (vang < 0) {
      o->ang = o->wang;
      o->dir = 0;
    }
  } else
    o->ang = o->wang;

  if (!o->dead)
    if (o->ehang != o->wehang) {
      float vang = fmodf(o->wehang - o->ehang, PI2);
      if (vang < 0)
        vang += PI2;
      if (vang > PI)
        vang -= PI2;
      if (vang < 0)
        o->edir = 1;
      else if (vang > 0)
        o->edir = 2;
    }
  if (ntl_mode && o->edir) {
    float speed = o->cv == 41 && !o->cusk ? .038f : .1f;
    float delta = remainderf(o->wehang - o->ehang, PI2);
    float step = speed * world.data.vfr;
    if (fabsf(delta) <= step) {
      o->ehang = o->wehang;
      o->edir = 0;
    } else {
      o->ehang += o->edir == 1 ? -step : step;
      if (o->ehang < 0) o->ehang += PI2;
      if (o->ehang >= PI2) o->ehang -= PI2;
    }
  } else if (o->edir == 1) {
    float tang = fmodf(o->wehang - o->ehang, PI2);
    if (tang < 0)
      tang += PI2;
    if (tang > PI)
      tang -= PI2;
    o->ehang += tang * gdata->data.p12[gdata->data.vfrb];
    if (o->ehang < 0 || o->ehang >= PI2)
      o->ehang = fmodf(o->ehang, PI2);
    if (o->ehang < 0)
      o->ehang += PI2;
    float vang = fmodf(o->wehang - o->ehang, PI2);
    if (vang < 0)
      vang += PI2;
    if (vang > PI)
      vang -= PI2;
    if (vang > 0) {
      o->ehang = o->wehang;
      o->edir = 0;
    }
  } else if (o->edir == 2) {
    float tang = fmodf(o->wehang - o->ehang, PI2);
    if (tang < 0)
      tang += PI2;
    if (tang > PI)
      tang -= PI2;
    o->ehang += tang * gdata->data.p12[gdata->data.vfrb];
    if (o->ehang < 0 || o->ehang >= PI2)
      o->ehang = fmodf(o->ehang, PI2);
    if (o->ehang < 0)
      o->ehang += PI2;
    float vang = fmodf(o->wehang - o->ehang, PI2);
    if (vang < 0)
      vang += PI2;
    if (vang > PI)
      vang -= PI2;
    if (vang < 0) {
      o->ehang = o->wehang;
      o->edir = 0;
    }
  }
  if (!o->dead) {
    o->xx += cosf(o->ang) * csp;
    o->yy += sinf(o->ang) * csp;
    o->chl += csp / o->msl;
  }
  if (gdata->data.vfrb > 0) {
    int k = 0;
    int pts_len = o->count;
    for (int j = pts_len - 1; j >= 0; j--) {
      int po_i = j;
      if (o->pts[po_i].dying) {
        k++;
        o->pts[po_i].da += .0015 * gdata->data.vfrb;
        if (o->pts[po_i].da >= 1) {
          o->pts[po_i].da = 1;
          if (k >= 4) {
            remove_knot(o, j);
          }
        }
      }
    }

    pts_len = o->count;
    for (int j = pts_len - 1; j >= 0; j--) {
      int po_i = j;
      if (o->pts[po_i].ftg > 0) {
        int k = gdata->data.vfrb;
        if (k > o->pts[po_i].ftg)
          k = o->pts[po_i].ftg;
        o->pts[po_i].ftg -= k;
        for (int qq = 0; qq < k; qq++) {
          o->pts[po_i].fx = o->pts[po_i].fxs[o->pts[po_i].fpos];
          o->pts[po_i].fy = o->pts[po_i].fys[o->pts[po_i].fpos];
          o->pts[po_i].fltn = o->pts[po_i].fltns[o->pts[po_i].fpos];
          o->pts[po_i].fsmu = o->pts[po_i].fsmus[o->pts[po_i].fpos];
          o->pts[po_i].fxs[o->pts[po_i].fpos] = 0;
          o->pts[po_i].fys[o->pts[po_i].fpos] = 0;
          o->pts[po_i].fltns[o->pts[po_i].fpos] = 0;
          o->pts[po_i].fsmus[o->pts[po_i].fpos] = 0;
          o->pts[po_i].fpos++;
          if (o->pts[po_i].fpos >= GD_EEZ)
            o->pts[po_i].fpos = 0;
        }
      } else if (o->pts[po_i].ftg == 0) {
        o->pts[po_i].ftg = -1;
        o->pts[po_i].fx = 0;
        o->pts[po_i].fy = 0;
        o->pts[po_i].fltn = 0;
        o->pts[po_i].fsmu = 0;
      }
    }
  }

  float eye_ang = local_eyes ? o->eang : o->wang;

  /* Wyrm game/oef.c, lines 417–474. */
  /* Main.as `pma`: 4 for the one eye, 3 for the slug (OM, 2026-11-07). */
  float wx = cosf(eye_ang) * air_looks_pma(o);
  float wy = sinf(eye_ang) * air_looks_pma(o);
  if (o->rex < wx) {
    o->rex += gdata->data.vfr / 6.0f;
    if (o->rex >= wx)
      o->rex = wx;
  }
  if (o->rey < wy) {
    o->rey += gdata->data.vfr / 6.0f;
    if (o->rey >= wy)
      o->rey = wy;
  }
  if (o->rex > wx) {
    o->rex -= gdata->data.vfr / 6.0f;
    if (o->rex <= wx)
      o->rex = wx;
  }
  if (o->rey > wy) {
    o->rey -= gdata->data.vfr / 6.0f;
    if (o->rey <= wy)
      o->rey = wy;
  }
  if (gdata->data.vfrb > 0) {
    if (o->ftg > 0) {
      int k = gdata->data.vfrb;
      if (k > o->ftg)
        k = o->ftg;
      o->ftg -= k;
      for (int qq = 0; qq < k; qq++) {
        o->fx = o->fxs[o->fpos];
        o->fy = o->fys[o->fpos];
        o->fchl = o->fchls[o->fpos];
        o->fxs[o->fpos] = 0;
        o->fys[o->fpos] = 0;
        o->fchls[o->fpos] = 0;
        o->fpos++;
        if (o->fpos >= GD_EEZ)
          o->fpos = 0;
      }
    } else if (o->ftg == 0) {
      o->ftg = -1;
      o->fx = 0;
      o->fy = 0;
      o->fchl = 0;
    }
    if (o->fatg > 0) {
      int k = gdata->data.vfrb;
      if (k > o->fatg)
        k = o->fatg;
      o->fatg -= k;
      for (int qq = 0; qq < k; qq++) {
        o->fa = o->fas[o->fapos];
        o->fas[o->fapos] = 0;
        o->fapos++;
        if (o->fapos >= GD_AFC)
          o->fapos = 0;
      }
    } else if (o->fatg == 0) {
      o->fatg = -1;
      o->fa = 0;
    }
  }
  if (o->dead) {
    o->dead_amt += gdata->data.vfr * 0.02f;
    if (o->dead_amt >= 1) {

      return 0; /* host retires this instance after the frame */

      /* Wyrm game/oef.c, lines 479–483. */
    }
  } else if (o->alive_amt != 1) {
    o->alive_amt += gdata->data.vfr * 0.015f;
    if (o->alive_amt >= 1)
      o->alive_amt = 1;
  }

  return 1;
}

/* Wyrm game/redraw.c, lines 421–425. */
static inline bool point_in_snake_view(const game_data *gdata, float x,
                                       float y) {
  return x >= gdata->data.bpx1 && y >= gdata->data.bpy1 &&
         x <= gdata->data.bpx2 && y <= gdata->data.bpy2;
}

static int arp(snake *o, int q, float x, float y) {
  beads[q].xx = x;
  beads[q].yy = y;
  return q;
}
API(outline)
int outline(snake *o, float left, float top, float right, float bottom) {
  world.data.bpx1 = left;
  world.data.bpy1 = top;
  world.data.bpx2 = right;
  world.data.bpy2 = bottom;

  {

    /* Wyrm game/redraw.c, lines 1579–1597. */
    int pts_len = o->count;
    /* The head can enter before any stored body point crosses the edge. The
       renderer still needs one body point before it can build the centreline.
     */
    int iiv =
        pts_len > 0 && point_in_snake_view(gdata, o->xx + o->fx, o->yy + o->fy);

    for (int j = pts_len - 1; !iiv && j >= 0; j--) {
      body_part *po = o->pts + j;
      float px = po->xx + po->fx;
      float py = po->yy + po->fy;

      if (point_in_snake_view(gdata, px, py)) {
        iiv = true;
      }
    }
    if (o->iiv != iiv) {
      o->iiv = iiv;
      if (iiv && !ntl_mode)
        o->ehang = o->wehang = o->ang;
    }
  }

  if (!o->iiv)
    return 0;
  float hx = o->xx + o->fx, hy = o->yy + o->fy, px, py;
  if (o->count < 2 || o->sct < 2) {
    arp(o, 0, hx, hy);
    o->wehang = o->ang;
    return 1;
  }
  o->gptz = beads;

  /* Wyrm game/redraw.c, lines 1789–2094. */
  float rl = o->cfl;
  int pts_len = o->count;
  int po_i = pts_len - 1;

  float ix1 = 0, iy1 = 0, ix2 = 0, iy2 = 0, ax1 = 0, ay1 = 0, ax2 = 0, ay2 = 0;
  px = hx;
  py = hy;
  ax2 = px;
  ay2 = py;
  float px2 = 0, py2 = 0;
  float px3 = 0, py3 = 0;
  int po2_i = 0, po3_i = 0;
  int lpo_i = 0;
  float d = 0, d2 = 0;
  float dx = 0, dy = 0;
  float d3 = 0;
  float tx = 0, ty = 0;
  float rx = 0, ry = 0;
  tx = 0;
  ty = 0;
  float j = 0, k = 0, m = 0;
  float j2 = 0;
  float irl = 0;
  float wk = 0;
  float wwk = 0;
  float nkr = 0;
  float msl = o->msl;
  float mct = 6 / (1.0f * o->sep / 6.0f) * air_looks_density(o);

  float omct = mct;
  float rmct = 1 / mct;
  float sep = msl / mct;
  int ll = 0;
  po_i = pts_len - 1;
  px = o->pts[po_i].xx + o->pts[po_i].fx;
  py = o->pts[po_i].yy + o->pts[po_i].fy;
  d = sqrtf(powf(hx - px, 2) + powf(hy - py, 2));
  dx = d > 0 ? (hx - px) / d : 0;
  dy = d > 0 ? (hy - py) / d : 0;
  nkr = d / msl;
  int gpt_i, lgpt_i;
  int gpt2_i, lgpt2_i;
  int q = 0;
  po3_i = pts_len - 2;
  po2_i = pts_len - 1;
  px = hx;
  py = hy;
  px2 = o->pts[po2_i].xx + o->pts[po2_i].fx;
  py2 = o->pts[po2_i].yy + o->pts[po2_i].fy;

  if (po3_i >= 0) {
    px3 = o->pts[po3_i].xx + o->pts[po3_i].fx;
    py3 = o->pts[po3_i].yy + o->pts[po3_i].fy;
  }
  if (d > msl) {
    px = px2 + dx * msl;
    py = py2 + dy * msl;
  }
  ax1 = px + (px2 - px) * .5;
  ay1 = py + (py2 - py) * .5;
  if (nkr < 1) {
    ax1 += (px - ax1) * (1 - nkr);
    ay1 += (py - ay1) * (1 - nkr);
  }
  ax2 = px3 + (px2 - px3) * .5;
  ay2 = py3 + (py2 - py3) * .5;
  d2 = sqrtf(powf(hx - ax1, 2) + powf(hy - ay1, 2));
  k = sep;
  m = 1;
  if (q == MAX_BEADS)
    goto finished;
  gpt_i = arp(o, q, hx, hy);
  q++;
  o->gptz[gpt_i].d = 0;
  lgpt_i = gpt_i;
  wk++;
  while (k < d2) {
    tx = hx - m * dx * sep;
    ty = hy - m * dy * sep;
    if (q == MAX_BEADS)
      goto finished;
    gpt_i = arp(o, q, tx, ty);
    q++;
    d = sep;
    o->gptz[gpt_i].d = d;
    lgpt_i = gpt_i;
    wk++;
    if (ll == 1) {
      ll = 2;
      break;
    }
    rl -= rmct;
    if (rl <= 0) {
      ll = 1;
      m += (rmct + rl) / rmct;
      k += sep * (rmct + rl) / rmct;
    } else {
      m++;
      k += sep;
    }
  }
  irl = (k - d2) / msl;
  if (ll <= 1) {
    if (rl >= -1E-4 && rl <= 0)
      rl = 0;
    if (rl >= 0 || ll == 1) {
      if (nkr < 1) {
        px2 += (ax2 - px2) * .5 * (1 - nkr);
        py2 += (ay2 - py2) * .5 * (1 - nkr);
      }
      m = .5 + nkr - d2 / msl;
      while (irl >= 0 && irl < m) {
        k = irl / m;
        ix1 = ax1 + (px2 - ax1) * k;
        iy1 = ay1 + (py2 - ay1) * k;
        ix2 = px2 + (ax2 - px2) * k;
        iy2 = py2 + (ay2 - py2) * k;
        rx = ix1 + (ix2 - ix1) * k;
        ry = iy1 + (iy2 - iy1) * k;
        if (q == MAX_BEADS)
          goto finished;
        gpt_i = arp(o, q, rx, ry);
        q++;
        d = sqrtf(powf(o->gptz[gpt_i].xx - o->gptz[lgpt_i].xx, 2) +
                  powf(o->gptz[gpt_i].yy - o->gptz[lgpt_i].yy, 2));
        o->gptz[gpt_i].d = d;
        lgpt_i = gpt_i;
        wk++;
        if (ll == 1) {
          ll = 2;
          break;
        }
        rl -= rmct;
        if (rl <= 0) {
          ll = 1;
          irl += rmct + rl;
          rl = 0;
        } else
          irl += rmct;
      }
      irl -= m;
    }
    if (rl >= -1E-4 && rl <= 0)
      rl = 0;
  }
  int lj = o->count;
  pts_len = o->count;
  bool wsirl = false;
  if (ll <= 1) {
    wsirl = false;
    if (rl >= 0 || ll == 1) {
      float rmr = 0;
      po_i = lj - 1;
      for (j = pts_len - 1; j >= 2; j--) {
        lj = j;
        lpo_i = po_i;
        po3_i = (int)(j - 2);
        po2_i = (int)(j - 1);
        po_i = (int)j;
        px = o->pts[po_i].xx + o->pts[po_i].fx;
        py = o->pts[po_i].yy + o->pts[po_i].fy;
        px2 = o->pts[po2_i].xx + o->pts[po2_i].fx;
        py2 = o->pts[po2_i].yy + o->pts[po2_i].fy;
        px3 = o->pts[po3_i].xx + o->pts[po3_i].fx;
        py3 = o->pts[po3_i].yy + o->pts[po3_i].fy;
        ax1 = px + (px2 - px) * .5;
        ay1 = py + (py2 - py) * .5;
        ax2 = px2 + (px3 - px2) * .5;
        ay2 = py2 + (py3 - py2) * .5;
        m = o->pts[po_i].ltn + o->pts[po_i].fltn;
        wwk = omct * 2 + 2;
        if (o->pts[po_i].smu != o->pts[lpo_i].smu ||
            o->pts[po_i].fsmu != o->pts[lpo_i].fsmu) {
          irl *= (o->pts[lpo_i].smu + o->pts[lpo_i].fsmu) /
                 (o->pts[po_i].smu + o->pts[po_i].fsmu);
          mct = omct * (o->pts[po_i].smu + o->pts[po_i].fsmu);
          rmct = 1 / mct;
          sep = msl / mct;
        }
        rl -= rmr * rmct;
        while (irl < m) {
          k = irl / m;
          ix1 = ax1 + (px2 - ax1) * k;
          iy1 = ay1 + (py2 - ay1) * k;
          ix2 = px2 + (ax2 - px2) * k;
          iy2 = py2 + (ay2 - py2) * k;
          rx = ix1 + (ix2 - ix1) * k;
          ry = iy1 + (iy2 - iy1) * k;
          if (q == MAX_BEADS)
            goto finished;
          gpt_i = arp(o, q, rx, ry);
          q++;
          if (wk <= wwk) {
            d = sqrtf(powf(o->gptz[gpt_i].xx - o->gptz[lgpt_i].xx, 2) +
                      powf(o->gptz[gpt_i].yy - o->gptz[lgpt_i].yy, 2));
            o->gptz[gpt_i].d = d;
            lgpt_i = gpt_i;
            wk++;
          }
          if (ll == 1) {
            ll = 2;
            j = -9999;
            break;
          }
          rl -= rmct;
          if (rl <= 0) {
            ll = 1;
            irl += rmct + rl;
          } else
            irl += rmct;
        }
        irl -= m;
        rmr = irl / rmct;
        rl += irl;
        wsirl = true;
      }
    }
    if (wsirl)
      rl -= irl;
  }
  if (ll <= 1) {
    if (rl >= -1E-4 && rl <= 0)
      rl = 0;
    if (rl >= 0 || ll == 1) {
      po_i = (int)(lj - 1);
      po2_i = (int)(lj - 2);
      if (po_i >= 0) {
        px = o->pts[po_i].xx + o->pts[po_i].fx;
        py = o->pts[po_i].yy + o->pts[po_i].fy;
      }
      px2 = o->pts[po2_i].xx + o->pts[po2_i].fx;
      py2 = o->pts[po2_i].yy + o->pts[po2_i].fy;
      while (rl >= 0 || ll == 1) {
        rx = px2 - (px - px2) * (irl - .5);
        ry = py2 - (py - py2) * (irl - .5);
        if (q == MAX_BEADS)
          goto finished;
        gpt_i = arp(o, q, rx, ry);
        q++;
        if (wk <= wwk) {
          d = sqrtf(powf(o->gptz[gpt_i].xx - o->gptz[lgpt_i].xx, 2) +
                    powf(o->gptz[gpt_i].yy - o->gptz[lgpt_i].yy, 2));
          o->gptz[gpt_i].d = d;
          lgpt_i = gpt_i;
          wk++;
        }
        if (ll == 1) {
          ll = 2;
          j = -9999;
          break;
        }
        rl -= rmct;
        if (rl <= 0) {
          ll = 1;
          irl += rmct + rl;
        } else
          irl += rmct;
        if (rl >= -1E-4 && rl <= 0)
          rl = 0;
      }
    }
  }
  k = wk - 1;
  int gptz_len = q;
  if (k >= gptz_len)
    k = gptz_len;

  if (k >= 3) {
    d3 = 0;
    for (j = 0; j < k - 1; j++) {
      gpt_i = j;
      d3 += o->gptz[gpt_i].d;
    }
    lgpt_i = 0;
    lgpt2_i = 0;
    m = d3 / (k - 2);
    j = 1;
    j2 = 1;
    float v = m;
    for (j = 0; j < k; j++) {
      o->gptz[(int)j].ox = o->gptz[(int)j].xx;
      o->gptz[(int)j].oy = o->gptz[(int)j].yy;
    }
    for (j = 1; j < k; j++) {
      gpt_i = j;
      while (true) {
        gpt2_i = j2;
        if (v < o->gptz[gpt2_i].d) {
          o->gptz[gpt_i].xx =
              o->gptz[lgpt2_i].ox + (o->gptz[gpt2_i].ox - o->gptz[lgpt2_i].ox) *
                                        v / o->gptz[gpt2_i].d;
          o->gptz[gpt_i].yy =
              o->gptz[lgpt2_i].oy + (o->gptz[gpt2_i].oy - o->gptz[lgpt2_i].oy) *
                                        v / o->gptz[gpt2_i].d;
          o->gptz[gpt_i].xx +=
              (o->gptz[gpt_i].ox - o->gptz[gpt_i].xx) * powf(j / k, 2);
          o->gptz[gpt_i].yy +=
              (o->gptz[gpt_i].oy - o->gptz[gpt_i].yy) * powf(j / k, 2);
          v += m;
          break;
        } else {
          v -= o->gptz[gpt2_i].d;
          lgpt2_i = gpt2_i;
          j2++;
          if (j2 >= k) {
            j = k + 1;
            break;
          }
        }
      }
      lgpt_i = gpt_i;
    }
  }

finished:
  o->wehang = o->ang;
  if (q >= 2) {
    float dx = beads[1].xx - beads[0].xx, dy = beads[1].yy - beads[0].yy;
    if (ntl_mode) {
      /* NTL samples the neck tangent from a 256 by 256 atan2 table. */
      const int limits[] = {4, 8, 16, 127}, scales[] = {32, 16, 8, 1};
      for (int i = 0; i < 4; i++) {
        int limit = limits[i];
        if (dx >= -limit && dy >= -limit && dx < limit && dy < limit) {
          dx = floorf(dx * scales[i]);
          dy = floorf(dy * scales[i]);
          break;
        }
      }
    }
    o->wehang = atan2f(dy, dx) + PI;
  }
  return q;
}

API(mouse_axis) int mouse_axis(float dx, float dy) {
  /* Zero means that this motion keeps the previous aim. Other results pack
     the signed thousandths from mobile_controls_get_aim in two 16-bit halves.
   */
  __typeof__(mouse_state) *state = &mouse_state;

  /* Wyrm mobile/mobile_controls.c, lines 943–948. */
  float length = sqrtf(dx * dx + dy * dy);
  if (length > 1.0f) {
    state->joystick_axis[0] = dx / length;
    state->joystick_axis[1] = dy / length;
    state->aim_valid = true;
  }

  if (length <= 1)
    return 0;
  int x = (int)(state->joystick_axis[0] * 1000.0f),
      y = (int)(state->joystick_axis[1] * 1000.0f);
  return (int)(((uint32_t)(uint16_t)x << 16) | (uint16_t)y);
}
API(aim_angle) float aim_angle(int x, int y) { return atan2f(y, x); }
API(heading_byte) int heading_byte(float ang) {

  /* Wyrm game/input.c, lines 429–431. */
  ang = fmodf(ang, PI2);
  if (ang < 0)
    ang += PI2;
  int sang = (int)floorf((gdata->data.protocol_version >= 5 ? 251 : 16777215) *
                         ang / PI2);

  return sang;
}

API(clear_keys) void clear_keys(void) {
  world.data.kd_l_frb = world.data.kd_r_frb = 0;
}
/* Manual input from game/input.c, lines 383–440. The caller writes the
   returned byte to the browser socket when the transport is writable. */
API(sample_heading) int sample_heading(snake *me, int x, int y, float now) {
  if (x != last_x || y != last_y)
    want_heading = true;
  /* Grove accepts a heading exactly on the next 7 ms tick. Keep the
     existing strict interval for all other servers. */
  const float elapsed = now - last_aim_ms;
  if (!want_heading || (aim_interval_ms == 7 ? elapsed < 7 : elapsed <= aim_interval_ms))
    return -1;
  want_heading = false;
  last_x = x;
  last_y = y;
  int value = heading_byte(x * x + y * y > 256 ? atan2f(y, x) : me->wang);
  if (value == last_heading)
    return -1;
  /* Raw pointer events can move within one wire heading. Only an outgoing
     turn should start the web transport's next send interval. */
  last_aim_ms = now;
  last_heading = value;
  return value;
}
/* A pointer event may arrive between frames. The browser can wake up at the
   same gate used by sample_heading without tracking a second send clock. */
API(heading_wait) float heading_wait(float now) {
  return want_heading ? fmaxf(0, aim_interval_ms - (now - last_aim_ms)) : -1;
}
API(boost_due) int boost_due(int active, int sent, float now, float last) {
  return active != sent && now - last > ARENA_BOOST_MS;
}
API(key_turn) int key_turn(snake *me, int left, int right, float now) {
  gdata->data.ctm = now;
  if (left)
    gdata->data.kd_l_frb += gdata->data.vfrb;
  if (right)
    gdata->data.kd_r_frb += gdata->data.vfrb;

  /* Wyrm game/input.c, lines 316–343. */
  if (gdata->data.kd_l_frb > 0 || gdata->data.kd_r_frb > 0)
    if (gdata->data.ctm - gdata->data.lkstm > ARENA_TURN_MS) {
      gdata->data.lkstm = gdata->data.ctm;
      if (gdata->data.kd_r_frb > 0)
        if (gdata->data.kd_l_frb > gdata->data.kd_r_frb) {
          gdata->data.kd_l_frb -= gdata->data.kd_r_frb;
          gdata->data.kd_r_frb = 0;
        }
      if (gdata->data.kd_l_frb > 0)
        if (gdata->data.kd_r_frb > gdata->data.kd_l_frb) {
          gdata->data.kd_r_frb -= gdata->data.kd_l_frb;
          gdata->data.kd_l_frb = 0;
        }
      if (gdata->data.kd_l_frb > 0) {
        int v = gdata->data.kd_l_frb;
        if (v > 127)
          v = 127;
        gdata->data.kd_l_frb -= v;
        me->eang -= gdata->data.mamu * v * me->scang * me->spang;
        return v;
      } else if (gdata->data.kd_r_frb > 0) {
        int v = gdata->data.kd_r_frb;
        if (v > 127)
          v = 127;
        gdata->data.kd_r_frb -= v;
        me->eang += gdata->data.mamu * v * me->scang * me->spang;
        if (gdata->data.protocol_version >= 5)
          v += 128;
        return v;
      }
    }

  return -1;
}

static float camera[3];
API(camera_frame)
float *camera_frame(snake *me, float zoom, int auto_zoom, int look_ahead,
                    int wmd, float width, float height) {

  /* Wyrm game/oef.c, lines 206–213. */
  if (!auto_zoom) {
    wyrm_air_zoom = 1.0f; /* Auto zoom off (OM, 2026-11-09). */
  } else if (me && !me->dead) {
    float target = (0.35f + 0.35f / fmaxf(1.0f, (me->sct + 16) / 36.0f)) / 0.7f;
    float step = 0.0002f / 0.7f * fmaxf(gdata->data.vfr, 0.0f);
    if (wyrm_air_zoom < target)
      wyrm_air_zoom = fminf(target, wyrm_air_zoom + step);
    else if (wyrm_air_zoom > target)
      wyrm_air_zoom = fmaxf(target, wyrm_air_zoom - step);
  }

  /* Wyrm game/redraw.c, lines 1430–1438. */
  if (gdata->data.fvtg > 0) {
    gdata->data.fvtg--;
    gdata->data.fvx = gdata->data.fvxs[gdata->data.fvpos];
    gdata->data.fvy = gdata->data.fvys[gdata->data.fvpos];
    gdata->data.fvxs[gdata->data.fvpos] = 0;
    gdata->data.fvys[gdata->data.fvpos] = 0;
    gdata->data.fvpos++;
    if (gdata->data.fvpos >= GD_VFC)
      gdata->data.fvpos = 0;
  }

  float vfr = world.data.vfr;
  int vfrb = world.data.vfrb;
  bool upright = height > width;
  if (!look_ahead) {
    look_lav = 0;
    look_lav_d = 75;
  } else {

    /* Wyrm mobile/mobile_controls.c, lines 123–124. */
    float s = upright ? cosf(me->eang) : sinf(me->eang);
    s = s < 0.0f ? -(s * s) : s * s;

    /* Wyrm mobile/mobile_controls.c, lines 126–139. */
    if (wmd) {
      if (look_lav_d != 125.0f) {
        look_lav_d += vfr * 0.5f;
        if (look_lav_d >= 125.0f)
          look_lav_d = 125.0f;
      }
    } else if (look_lav_d != 75.0f) {
      look_lav_d -= vfr * 0.25f;
      if (look_lav_d <= 75.0f)
        look_lav_d = 75.0f;
    }
    float step = s * look_lav_d - look_lav;
    if (step < -160.0f)
      step = -160.0f;
    if (step > 160.0f)
      step = 160.0f;
    float k = wmd ? 0.01f : 0.005f;
    look_lav += step * (1.0f - powf(1.0f - k, (float)vfrb));
  }
  camera[2] = zoom * wyrm_air_zoom;
  float offset = look_lav * (fminf(width, height) / 480) / camera[2];
  camera[0] = me->xx + me->fx + world.data.fvx + (upright ? offset : 0);
  camera[1] = me->yy + me->fy + world.data.fvy + (upright ? 0 : offset);
  return camera;
}
/* Packed snapshot used by the HUD and WebGL. The engine retains ownership. */
static float snapshot[32];
API(read_snake) float *read_snake(const snake *o) {
  const float values[] = {
      o->xx,  o->yy,    o->ang,   o->wang,      o->ehang,    o->wehang, o->sp,
      o->tsp, o->sfr,   o->sc,    o->ssp,       o->fsp,      o->msp,    o->fx,
      o->fy,  o->sct,   o->fam,   o->alive_amt, o->dead_amt, o->rex,    o->rey,
      o->dir, o->scang, o->spang, o->sep,       o->msl,      o->chl,    o->cfl,
      o->fa};
  memcpy(snapshot, values, sizeof(values));
  return snapshot;
}

/* Transport live server knots to the opt-in VM bot in tail-to-neck order. */
static float guard_points[1 + 4 * 640];
API(guard_knots) float *guard_knots(const snake *s, float x, float y, int own, int cap) {
  int n = 0;
  if (cap < 2) { guard_points[0] = 0; return guard_points; }
  if (cap > 640) cap = 640;
  for (int i = 0; i < s->count; i++) {
    const body_part *p = s->pts + i;
    if (!p->dying && (own || (fabsf(p->xx-x) <= 1250 && fabsf(p->yy-y) <= 1250))) n++;
  }
  int seen = 0, written = 0;
  for (int i = 0; i < s->count && written < cap; i++) {
    const body_part *p = s->pts + i;
    if (p->dying || (!own && (fabsf(p->xx-x) > 1250 || fabsf(p->yy-y) > 1250))) continue;
    if (n > cap && seen++ != (int)((long long)written * (n-1) / (cap-1))) continue;
    float *dst = guard_points + 1 + 4 * written++;
    dst[0] = p->xx; dst[1] = p->yy; dst[2] = p->fx; dst[3] = p->fy;
  }
  guard_points[0] = written;
  return guard_points;
}

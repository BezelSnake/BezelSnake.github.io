/* SPDX-License-Identifier: GPL-3.0-only
 * Short-horizon escape checks for the Wyrm player bot. All coordinates use
 * the server spine (xx/yy). The player's own body is safe to cross.
 */
typedef struct { v2 from, to; double radius; } barrier;
typedef struct { v2 start, velocity; double radius; } moving_head;
static barrier nearby[MAX_KNOTS + MAX_SNAKES];
static moving_head heads[MAX_SNAKES];
static int barrier_count, head_count;
static uint64_t escape_until;
static double escape_angle;

static double angle_delta(double a, double b) {
  return remainder(a - b, 2 * M_PI);
}

static double segment_dist(v2 p, v2 a, v2 b) {
  double dx = b.x-a.x, dy = b.y-a.y, len2 = dx*dx + dy*dy;
  double t = len2 ? fmin(1, fmax(0, ((p.x-a.x)*dx + (p.y-a.y)*dy)/len2)) : 0;
  return sqrt(dist2(p.x, p.y, a.x+t*dx, a.y+t*dy));
}

static void nearby_obstacles(game_data *g, double reach) {
  barrier_count = head_count = 0;
  v2 origin = {B.hx, B.hy};
  for (int i = 0; i < g->data.snake_count-1; ++i) {
    snake *s = &g->data.snakes[i];
    double radius = B.radius + ntl_width(s->sc)*.5;
    v2 head = {s->xx, s->yy}, next = head;
    double speed = s->sp * 31.25;
    if (hypot(head.x-B.hx, head.y-B.hy) <= reach + radius + speed*.64)
      heads[head_count++] = (moving_head){head,{speed*cos(s->ang),speed*sin(s->ang)},radius};
    for (int j = s->count-1; j >= 0; --j) {
      v2 point = {s->pts[j].xx, s->pts[j].yy};
      // The snapshot clips distant sections. Do not join across a missing loop.
      v2 end = dist2(point.x,point.y,next.x,next.y) < 320*320 ? next : point;
      if (segment_dist(origin, point, end) <= reach + radius)
        nearby[barrier_count++] = (barrier){point,end,radius};
      next = point;
    }
  }
}

typedef struct { double clearance; bool intercept; } forecast;
static forecast project(game_data *g, double goal, double speed, double turn_rate) {
  const double dt = .08;
  v2 p = {B.hx, B.hy};
  double heading = B.ang;
  forecast result = {1e5, false};
  for (int step = 1; step <= 8; ++step) {
    double t = dt*step;
    double turn = fmax(-dt*turn_rate, fmin(dt*turn_rate, angle_delta(goal,heading)));
    p.x += cos(heading + turn*.5)*speed*dt;
    p.y += sin(heading + turn*.5)*speed*dt;
    heading += turn;
    double wall = B.pts_r - hypot(p.x-B.centre,p.y-B.centre) - B.radius;
    if (ring_blocks(g, p.x, p.y, B.radius)) wall = fmin(wall,-B.radius);
    result.clearance = fmin(result.clearance,wall);
    for (int j = 0; j < barrier_count; ++j) {
      barrier *b = &nearby[j];
      result.clearance = fmin(result.clearance,segment_dist(p,b->from,b->to)-b->radius);
    }
    for (int j = 0; j < head_count; ++j) {
      moving_head *h = &heads[j];
      v2 future = {h->start.x+t*h->velocity.x,h->start.y+t*h->velocity.y};
      // The head lays down a new piece of body as it cuts across the coil.
      double gap = segment_dist(p,h->start,future)-h->radius;
      result.clearance = fmin(result.clearance,gap);
      double approach = hypot(h->start.x-B.hx,h->start.y-B.hy) - hypot(p.x-future.x,p.y-future.y);
      if (gap < .85*B.radius && approach > .35*B.radius) result.intercept = true;
    }
  }
  return result;
}

static void protect_path(game_data *g) {
  snake *me = find_me(g);
  if (escape_until && tick_ms >= escape_until) {
    escape_until = 0;
    if (B.state == BOT_CIRCLE && B.xn >= 2) {
      v2 contact = body_at(closest_along());
      if (hypot(contact.x-B.hx,contact.y-B.hy) > 2.75*B.width) {
        B.state = BOT_TOCIRCLE;
        to_circle(g);
      }
    }
  }
  double normal = fmin(me->sp, NTL_SPEED_BASE)*31.25;
  double fast = fmax(me->sp, 12)*31.25;
  double scale = (7-fmin(me->sc,7))/6;
  double turn_rate = 4.125*(.13 + .87*scale*scale);
  double planned = atan2(B.goal.y-B.hy,B.goal.x-B.hx);
  nearby_obstacles(g, fast*.64 + B.width);
  forecast current = project(g,planned,B.boost ? fast : normal,turn_rate);
  // Baseline Wyrm may already have steered away from a closing head.
  bool threat = current.intercept || (head_count && project(g,B.ang,normal,turn_rate).intercept);
  if (!threat && tick_ms >= escape_until && current.clearance > .2*B.radius) return;

  double routes[] = {planned,B.ang,B.ang+.65,B.ang-.65,B.ang+1.5,B.ang-1.5,
                     B.ang+2.65,B.ang-2.65,escape_angle};
  bool holding = tick_ms < escape_until;
  double best = -INFINITY, best_angle = planned;
  bool boost = false;
  for (int i = 0; i < (holding ? 9 : 8); ++i) {
    for (int sprint = 0; sprint <= 1; ++sprint) {
      if (sprint && !(threat || holding || B.boost)) continue;
      forecast path = project(g,routes[i],sprint ? fast : normal,turn_rate);
      // Spend mass only when a full boost arc clears the body and the wall.
      if (sprint && path.clearance < B.radius*.12) continue;
      double utility = fmin(path.clearance,2*B.width)
                     - .22*B.radius*fabs(angle_delta(routes[i],planned));
      if (sprint) utility += B.width;
      if (holding) utility -= .35*B.radius*fabs(angle_delta(routes[i],escape_angle));
      if (utility > best) { best = utility; best_angle = routes[i]; boost = sprint; }
    }
  }
  if (threat && boost) escape_until = tick_ms + 240;
  if (boost) escape_angle = best_angle;
  B.boost = boost;
  head_for(best_angle);
}

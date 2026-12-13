
// Private Grove starts cold. Give the oversized trio a chance to coil before
// the small trio fills its space. Keep the real slot for names, skins and RNG.
fn private_spawn(bot: usize, seats: usize, random: &mut Random) -> (usize, f64, usize) {
    let size_slot = match bot % 20 {
        3..=5 => bot + 10,
        13..=15 => bot - 10,
        _ => bot,
    };
    // Larger arenas admit more bots before the player joins. Let later slots
    // try more locations before Grove's normal half-size fallback.
    let (bonus, padding, trials) = match seats {
        20 => (800, 35., 48),
        30 => (1000, 30., 72),
        _ => (1000, 30., 96),
    };
    let rolled = segments(size_slot, random);
    let count = if rolled <= 16 {
        // Preserve the two smallest size ranges, including newborns.
        rolled
    } else {
        let score = physics::score(rolled, 0.) as u32;
        physics::MassFloor::for_score(score + bonus).map_or(rolled, |m| m.segments)
    };
    (count, padding, trials)
}

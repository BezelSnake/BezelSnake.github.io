
pub(super) const DOME_RADIUS:f64=2400.0;
// One dedicated large slot. The other slots sample symmetric tails, with
// an independent seed per life. Every admission retry keeps the same mass.
pub(super) fn dome_mass(bot:usize, life:u64)->physics::MassFloor{
    let target=if bot==0 {6200} else {
        let mut rng=Random::new(SEED.hash_one(("dome-size",bot,life)));
        // Unit is uniform in [0,1). The eight bins give 1:3:3:1 odds.
        match (rng.unit()*8.) as u32 {
            0=>1000, 1..=3=>2000, 4..=6=>3000, _=>4000,
        }
    };
    physics::MassFloor::for_score(target).expect("validated Grove starting mass")
}

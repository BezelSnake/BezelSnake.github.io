
// Browser host glue. One dedicated worker runs one authoritative fixed-step
// simulation plus the normal received-frame bot seats. No listeners or threads.
use std::cell::{Cell, RefCell};
struct Clock { wall: Cell<f64>, dt: f64, max_tick: Option<f64> }
struct Shared {
    clock: Clock,
    bots: AtomicUsize,
    pending: Vec<AtomicUsize>,
}
impl Shared {
    fn wake_socket(&self) -> Result<(),String> { Ok(()) }
}
struct LocalHost {
    sim: Simulation,
    bots: Bots,
    input: Sender<Command>,
    output: Receiver<Vec<Delivery>>,
    joined: bool,
    generation: u64,
}
impl LocalHost {
    fn start(size:u32) -> Result<Self,String> {
        let mut config: HostConfig=serde_json::from_str(include_str!("arena.json")).map_err(|e|e.to_string())?;
        let players=config.players.max;
        if size!=0 {
            let w=&mut config.simulation.world;
            // Preserve area per seat, pickup density and refill rate. Multiples
            // of ten also keep the 60/30/10 name split exact at every size.
            let count=match size {1=>30,2=>40,3=>10,_=>return Err("unknown size".into())};
            let factor=count as f64 / config.bots.groups[0].count as f64;
            w.radius=if size==3 {super::grove::DOME_RADIUS} else {w.radius*factor.sqrt()};
            w.food_count=(w.food_count as f64*factor).round() as usize;
            w.ambient_replenish_per_second*=factor;
            w.prey.count=(w.prey.count as f64*factor).round() as usize;
            config.bots.groups[0].count=count;
        }
        // @host_setup
        let shared=Arc::new(Shared{
            clock:Clock{wall:Cell::new(0.),dt:world.dt(),max_tick:None},
            bots:AtomicUsize::new(0),
            pending:(0..players).map(|_|AtomicUsize::new(0)).collect(),
        });
        let (input,commands)=mpsc::channel();
        let (sockets,output)=mpsc::channel();
        let (sender,deliveries)=mpsc::channel();
        let (_,controls)=mpsc::channel();
        let bots=Bots {
            first:players,max_clients:players,seats:Vec::new(),
            positions:vec![NO_SEAT;capacity],generations:vec![0;capacity],
            policy:ForagerBot::grove(),stride:1,deliveries,
            commands:input.clone(),shared:shared.clone(),latency,
            random:Random::new(u64::from(config.seed)^0x626f_7473_0000),
            interval:decision_seconds,
        };
        let sim=Simulation{
            world,commands,batches:vec![Vec::new(),Vec::new()],routes:vec![sockets,sender],
            max_clients:players,generations:vec![0;players+capacity],bots:HostBots{roster,controls},
            waiting:VecDeque::new(),next_spawn_tick:0,next_spawn_at:0.,
            last_spawn_tick:None,last_spawn_at:None,shared,ticks:0,deferred:0,
        };
        Ok(Self{sim,bots,input,output,joined:false,generation:0})
    }
    fn send(&mut self, packet:&[u8], time:f64) ->Result<(),String>{
        let command=if !self.joined {
            let appearance=parse_login_with_owner(packet,None)?;
            self.joined=true;
            self.generation+=1;
            Command::Connect{slot:0,generation:self.generation,appearance,session_id:false,physical_food:false,
                             protocol13:false,full_minimap:false}
        } else {
            Command::Message{slot:0,generation:self.generation,bytes:packet.to_vec(),sent:time}
        };
        self.sim.shared.pending[0].fetch_add(1,Ordering::Relaxed);
        self.input.send(command).map_err(|e|e.to_string())
    }
    // Retire only the human seat through the normal server command queue.
    // The world clock, food, pending bot admissions and forager state survive.
    fn leave(&mut self) -> Result<(),String> {
        if !self.joined {return Ok(());}
        self.joined=false;
        self.sim.shared.pending[0].fetch_add(1,Ordering::Relaxed);
        self.input.send(Command::Disconnect{slot:0,generation:self.generation})
            .map_err(|e|e.to_string())
    }
    fn tick(&mut self, bytes:&mut Vec<u8>) ->Result<(),String>{
        let s=&mut self.sim;
        s.apply_commands()?;
        s.advance_tick()?;
        s.ticks+=1;
        s.hand_over()?;
        let now=s.world.time();
        s.shared.clock.wall.set(now);
        let b=&mut self.bots;
        while let Ok(batch)=b.deliveries.try_recv(){b.deliver_batch(batch)?;}
        for seat in &mut b.seats{
            seat.run(now,&b.commands,&b.latency,&mut b.random,b.interval,&mut b.policy)?;
        }
        while let Ok(batch)=self.output.try_recv(){
            for d in batch{
                if !self.joined || d.session()!=(0,self.generation) { continue; }
                match d{
                    Delivery::Frames{frames,..}=>for (_,payload) in frames{
                        // The browser requests bare framing. Retain each
                        // WebSocket message boundary inside the transfer.
                        let body=&payload[2..];
                        bytes.extend_from_slice(&(body.len() as u32).to_le_bytes());
                        bytes.extend_from_slice(body);
                    },
                    Delivery::Closed{reason,..}=>return Err(reason),
                    _=>{}
                }
            }
        }
        Ok(())
    }
}

#[derive(Default)]
struct Bridge { host:Option<LocalHost>, buf:Vec<u8>, error:String }
thread_local!{ static ROOM:RefCell<Bridge>=RefCell::new(Bridge::default()); }
fn checked(op:impl FnOnce(&mut Bridge)->Result<(),String>)->i32{
    ROOM.with_borrow_mut(|room|{
        match op(room) {
            Ok(())=>0,
            Err(message)=>{room.error=message;-1}
        }
    })
}
#[unsafe(no_mangle)]
pub extern "C" fn open_room(size:u32)->i32 {
    checked(|r|{r.host=Some(LocalHost::start(size)?); Ok(())})
}
#[unsafe(no_mangle)]
pub extern "C" fn leave_player()->i32 {
    checked(|r|{r.buf.clear();r.host.as_mut().unwrap().leave()})
}
#[unsafe(no_mangle)]
pub extern "C" fn reserve_input(len:usize)->*mut u8{
    ROOM.with_borrow_mut(|r|{r.buf.resize(len,0);r.buf.as_mut_ptr()})
}
#[unsafe(no_mangle)]
pub extern "C" fn input(time:f64)->i32 {
    checked(|r|r.host.as_mut().unwrap().send(&r.buf,time))
}
#[unsafe(no_mangle)]
pub extern "C" fn step()->i32 {
    checked(|r|{r.buf.clear();r.host.as_mut().unwrap().tick(&mut r.buf)})
}
#[unsafe(no_mangle)]
pub extern "C" fn data()->*const u8 {ROOM.with_borrow(|r|r.buf.as_ptr())}
#[unsafe(no_mangle)]
pub extern "C" fn data_len()->usize {ROOM.with_borrow(|r|r.buf.len())}
#[unsafe(no_mangle)]
pub extern "C" fn error_text()->*const u8 {ROOM.with_borrow(|r|r.error.as_ptr())}
#[unsafe(no_mangle)]
pub extern "C" fn error_len()->usize {ROOM.with_borrow(|r|r.error.len())}
#[unsafe(no_mangle)]
pub extern "C" fn bot_count()->usize {
    ROOM.with_borrow(|r|r.host.as_ref().unwrap().bots.seats.len())
}

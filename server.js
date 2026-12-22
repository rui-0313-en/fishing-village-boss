
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static(path.join(__dirname, "public")));
const rooms = new Map();
const TOTAL=6, ROUNDS=9, ROUND_MS=30000, FINAL_ANIMATION_MS=14000, EVENT_MS=15000, EVENT_COST=50;
const code=()=>("FISH-"+Math.random().toString(36).slice(2,6).toUpperCase());
function freshRoom(hostId){
  let c=code(); while(rooms.has(c)) c=code();
  const room={code:c,hostId,status:"lobby",round:0,deadline:null,players:Array.from({length:6},(_,i)=>({id:i+1,name:`第${["一","二","三","四","五","六"][i]}組`,fish:20,gold:0,submitted:false,catch:0,lastIncome:0,history:[],eventChoice:null})),marketPrice:null,totalCatch:0,roundResults:null,timer:null,finishedAt:null,finalRevealAt:null,eventDay:3+Math.floor(Math.random()*7),eventResults:null};
  rooms.set(c,room); return room;
}
function pub(r){
 // 突發狀況選擇期間只暴露「已選擇」布林，不廣播各組實際選了哪個選項；結果在結束後才放入 eventResults。
 return {code:r.code,status:r.status,round:r.round,deadline:r.deadline,players:r.players.map(p=>({id:p.id,name:p.name,fish:p.fish,gold:p.gold,submitted:p.submitted,joined:!!p.joined,catch:p.catch,lastIncome:p.lastIncome,history:p.history,eventChosen:!!p.eventChoice})),marketPrice:r.marketPrice,totalCatch:r.totalCatch,roundResults:r.roundResults,finishedAt:r.finishedAt,finalRevealAt:r.finalRevealAt,eventResults:r.eventResults};
}
function emit(r){io.to(r.code).emit("state",pub(r));}
function settle(r){
 if(r.status!=="playing") return;
 clearTimeout(r.timer); r.timer=null;
 const active=r.players.filter(p=>p.joined);
 active.forEach(p=>{if(!p.submitted){p.catch=0;p.submitted=true;}});
 const q=active.reduce((s,p)=>s+p.catch,0);
 const price=Math.max(3,Math.floor(32-0.6*q));
 active.forEach(p=>{
   const caught=p.catch, before=p.fish, remaining=before-caught, income=caught*price;
   p.gold+=income;p.lastIncome=income;
   const next=r.round<ROUNDS?Math.min(30,remaining+Math.floor(remaining/2)):remaining;
   p.history.push({round:r.round,catch:caught,price,income,remaining,nextFish:next});
   p.fish=next;p.submitted=false;
 });
 r.totalCatch=q;r.marketPrice=price;r.deadline=null;r.eventResults=null;
 r.roundResults={round:r.round,totalCatch:q,price,players:active.map(p=>({id:p.id,name:p.name,catch:p.catch,income:p.lastIncome,fish:p.fish,gold:p.gold}))};
 r.status="result";emit(r);
}
function startPlaying(r,keepEventResults=false){
 clearTimeout(r.timer);
 r.status="playing";r.deadline=Date.now()+ROUND_MS;r.roundResults=null;r.marketPrice=null;r.totalCatch=0;
 if(!keepEventResults)r.eventResults=null;
 r.players.filter(p=>p.joined).forEach(p=>{p.submitted=false;p.catch=0;p.lastIncome=0;});
 emit(r);r.timer=setTimeout(()=>settle(r),ROUND_MS);
}
function startEmergency(r){
 clearTimeout(r.timer);
 r.status="emergency";r.deadline=Date.now()+EVENT_MS;r.roundResults=null;r.marketPrice=null;r.totalCatch=0;r.eventResults=null;
 r.players.forEach(p=>{p.eventChoice=null;});
 emit(r);r.timer=setTimeout(()=>finishEmergency(r),EVENT_MS);
}
function finishEmergency(r){
 if(r.status!=="emergency")return;
 clearTimeout(r.timer);r.timer=null;
 const active=r.players.filter(p=>p.joined);
 const results=active.map(p=>{
   const choice=p.eventChoice||"ignore"; // 逾時未選擇自動視為不必理會
   p.eventChoice=null;
   if(choice==="fence"){
     p.gold-=EVENT_COST;
     return {id:p.id,name:p.name,type:"fence",cost:EVENT_COST,loss:0};
   }
   const rolled=2+Math.floor(Math.random()*5); // 每組各自隨機損失 2～6 隻
   const loss=Math.min(rolled,Math.max(0,p.fish-2)); // 最少保留 2 隻
   p.fish-=loss;
   return {id:p.id,name:p.name,type:"ignore",cost:0,loss};
 });
 r.eventResults={round:r.round,players:results};
 startPlaying(r,true); // 突發狀況結束才開始完整 30 秒捕魚
}
io.on("connection",socket=>{
 socket.on("host:create",(_,ack)=>{const r=freshRoom(socket.id);socket.join(r.code);ack&&ack({ok:true,code:r.code,state:pub(r)});});
 socket.on("host:resume",(c,ack)=>{const r=rooms.get(String(c||"").toUpperCase());if(!r){ack&&ack({ok:false,error:"找不到此房間"});return;}const hostAlive=r.hostId&&io.sockets.sockets.get(r.hostId);if(hostAlive&&r.hostId!==socket.id){ack&&ack({ok:false,error:"老師仍在其他裝置連線"});return;}r.hostId=socket.id;socket.join(r.code);ack&&ack({ok:true,state:pub(r)});});
 socket.on("host:start",(c,ack)=>{const r=rooms.get(c);if(!r||r.hostId!==socket.id){ack&&ack({ok:false,error:"老師權限錯誤"});return;}if(r.status!=="lobby"){ack&&ack({ok:false,error:"遊戲已經開始"});return;}if(!r.players.some(p=>p.joined)){ack&&ack({ok:false,error:"至少要有一組學生加入才能開始"});return;}r.round=1;startPlaying(r);ack&&ack({ok:true});});
 socket.on("host:next",(c,ack)=>{const r=rooms.get(c);if(!r||r.hostId!==socket.id||r.status!=="result"){ack&&ack({ok:false,error:"目前無法進入下一回合"});return;}if(r.round>=ROUNDS){r.status="finished";r.deadline=null;r.eventResults=null;r.finishedAt=Date.now();r.finalRevealAt=r.finishedAt+FINAL_ANIMATION_MS;emit(r);ack&&ack({ok:true});return;}r.round++;if(r.round===r.eventDay)startEmergency(r);else startPlaying(r);ack&&ack({ok:true});});
 socket.on("host:skip-final",(c,ack)=>{const r=rooms.get(c);if(!r||r.hostId!==socket.id||r.status!=="finished"){ack&&ack({ok:false,error:"目前無法跳過動畫"});return;}r.finalRevealAt=Date.now();emit(r);ack&&ack({ok:true});});
 socket.on("player:join",(data,ack)=>{
   const r=rooms.get(String(data.code||"").toUpperCase());if(!r){ack&&ack({ok:false,error:"房間代碼不存在"});return;}
   const id=Number(data.group);if(id<1||id>6){ack&&ack({ok:false,error:"組別錯誤"});return;}
   const p=r.players[id-1];const prevAlive=p.socketId&&io.sockets.sockets.get(p.socketId);
   if(p.joined&&prevAlive&&p.socketId!==socket.id){ack&&ack({ok:false,error:"這個組別已被其他裝置加入"});return;}
   if(r.status!=="lobby"&&!p.joined){ack&&ack({ok:false,error:"遊戲已經開始，不能新加入"});return;}
   p.joined=true;p.socketId=socket.id;p.name=String(data.name||"").trim().slice(0,18)||p.name||`第${id}組`;
   socket.data.room=r.code;socket.data.group=id;socket.join(r.code);emit(r);ack&&ack({ok:true,state:pub(r)});
 });
 socket.on("player:rejoin",(data,ack)=>{
   const r=rooms.get(String(data.code||"").toUpperCase()),id=Number(data.group);if(!r||id<1||id>6){ack&&ack({ok:false,error:"無法恢復連線"});return;}
   const p=r.players[id-1];if(!p.joined){ack&&ack({ok:false,error:"組別尚未加入"});return;}
   if(p.socketId&&io.sockets.sockets.get(p.socketId)&&p.socketId!==socket.id){ack&&ack({ok:false,error:"此組別目前仍在其他裝置連線"});return;}
   p.socketId=socket.id;socket.data.room=r.code;socket.data.group=id;socket.join(r.code);ack&&ack({ok:true,state:pub(r)});
 });
 socket.on("player:event-choice",(choice,ack)=>{
   const r=rooms.get(socket.data.room),id=socket.data.group;if(!r||r.status!=="emergency"){ack&&ack({ok:false,error:"目前不是突發狀況選擇時間"});return;}
   const p=r.players[id-1];if(!p||!p.joined){ack&&ack({ok:false,error:"組別不存在"});return;}
   if(p.eventChoice){ack&&ack({ok:false,error:"已選擇，選擇後不可更改"});return;}
   if(choice!=="fence"&&choice!=="ignore"){ack&&ack({ok:false,error:"選項錯誤"});return;}
   if(choice==="fence"&&p.gold<EVENT_COST){ack&&ack({ok:false,error:"金幣不足 50 元，無法修築圍欄"});return;}
   p.eventChoice=choice;emit(r);
   ack&&ack({ok:true});if(r.players.filter(x=>x.joined).every(x=>x.eventChoice))finishEmergency(r);
 });
 socket.on("player:submit",(n,ack)=>{
   const r=rooms.get(socket.data.room),id=socket.data.group;if(!r||r.status!=="playing"){ack&&ack({ok:false,error:"目前不是捕撈時間"});return;}
   const p=r.players[id-1];if(!p||!p.joined||p.submitted){ack&&ack({ok:false,error:"已提交或組別不存在"});return;}
   const amount=Math.max(0,Math.min(p.fish,Math.floor(Number(n)||0)));p.catch=amount;p.submitted=true;emit(r);
   ack&&ack({ok:true});if(r.players.filter(x=>x.joined).every(x=>x.submitted))settle(r);
 });
 socket.on("session:leave",(c,ack)=>{
   const r=rooms.get(String(c||"").toUpperCase());
   if(r&&r.hostId===socket.id){
     socket.leave(r.code);
     if(r.status==="lobby"){io.to(r.code).emit("room:closed",r.code);rooms.delete(r.code);}
     else r.hostId=null;
   }else if(r&&socket.data.room===r.code){
     const p=r.players[(socket.data.group||0)-1];
     socket.leave(r.code);
     if(p&&p.socketId===socket.id){
       p.socketId=null;
       if(r.status==="lobby"){p.joined=false;p.name=`第${p.id}組`;}
       emit(r);
     }
     socket.data.room=null;socket.data.group=null;
   }
   ack&&ack({ok:true});
 });
 socket.on("disconnect",()=>{
   const r=rooms.get(socket.data.room);if(!r)return;
   const p=r.players[(socket.data.group||0)-1];if(p&&p.socketId===socket.id)p.socketId=null;
 });
});
const PORT=process.env.PORT||3000;
server.listen(PORT,()=>console.log("Fishing village game running on",PORT));

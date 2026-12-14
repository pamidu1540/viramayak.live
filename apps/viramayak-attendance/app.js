// SPDX-License-Identifier: MPL-2.0
const $=s=>document.querySelector(s);
const clock=new Intl.DateTimeFormat('en-LK',{timeZone:'Asia/Colombo',hour:'numeric',minute:'2-digit',second:'2-digit',hour12:true});
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let selectedGate = "";

function gateName(id) {
  return /^gate-[1-4]$/.test(id) ? `Gate ${id.at(-1)}` : id;
}

function renderScope(data) {
  const supervisor = data.scope === "supervisor";
  const filter = $("#gate-filter");
  $("#gate-filter-label").hidden = !supervisor;
  $("#gate-scope").textContent = supervisor ? "Supervisor" : gateName(data.scope);
  $(".metrics").classList.toggle("is-filtered", Boolean(data.selectedGate));
  if (supervisor) {
    const gates = [...new Set([...data.gates, ...data.tickets.map(ticket => ticket.gate)
      .filter(gate => /^gate-[1-4]$/.test(gate)), ...(data.selectedGate && data.selectedGate !== "legacy" ? [data.selectedGate] : [])])].sort();
    filter.replaceChildren(new Option("All gates", ""), ...gates.map(gate => new Option(gateName(gate), gate)),
      new Option("Unassigned / older scans", "legacy"));
    filter.value = selectedGate;
  }
}

$("#gate-filter").addEventListener("change", event => {
  selectedGate = event.currentTarget.value;
  page = 1;
  tickets = [];
  $(".metrics").classList.toggle("is-filtered", Boolean(selectedGate));
  $("#connection-status").textContent = "Loading attendance…";
  render();
  load();
});
let tickets=[],page=1,unlocked=false,busy=false,countdown=10,generation=0;
async function api(path,body){const r=await fetch(path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(10000)});const d=await r.json();if(!r.ok){const e=new Error(d.error||'Unable to load attendance');e.status=r.status;throw e;}return d;}
function lock(){selectedGate="";page=1;$("#gate-filter-label").hidden=true;$("#gate-scope").textContent="";unlocked=false;generation++;tickets=[];$('#activity').replaceChildren();$('#categories').replaceChildren();for(const id of ['admitted','approved','remaining','rate'])$('#'+id).textContent='—';$('#lock-screen').hidden=false;$('#station-pin').value='';$('#station-pin').focus();$('#poll-label').textContent='Locked';}
function render(){const admitted=tickets.filter(t=>t.admitted);const rate=tickets.length?Math.round(admitted.length/tickets.length*100):0;$('#admitted').textContent=admitted.length;$('#approved').textContent=tickets.length;$('#remaining').textContent=tickets.length-admitted.length;$('#rate').textContent=rate+'%';$('#rate-bar').style.width=rate+'%';$('#admitted-change').textContent='';
const groups=new Map();for(const t of tickets){const g=groups.get(t.category)||{total:0,used:0};g.total++;if(t.admitted)g.used++;groups.set(t.category,g);}$('#categories').innerHTML=[...groups].map(([name,g])=>`<div class="cat-row"><span class="cat-name">${esc(name)}</span><span class="cat-count">${g.used} <small>/ ${g.total}</small></span><div class="cat-track"><span style="--cat:#5684b8;width:${g.used/g.total*100}%"></span></div></div>`).join('');
const q=$('#search').value.trim().toLowerCase();const rows=admitted.filter(t=>[t.name,t.reference,t.category,gateName(t.gate),t.id].join(' ').toLowerCase().includes(q));const pages=Math.max(1,Math.ceil(rows.length/10));page=Math.min(page,pages);const start=(page-1)*10;$('#activity').innerHTML=rows.slice(start,start+10).map(t=>`<tr><td class="attendee">${esc(t.name)}</td><td>${esc(t.reference)}</td><td>${esc(t.id)}</td><td>${esc(t.category)}</td><td>${esc(gateName(t.gate))}</td><td>${t.admittedAt&&Number.isFinite(Date.parse(t.admittedAt))?clock.format(new Date(t.admittedAt)):'Not recorded'}</td><td><span class="status-pill">Admitted</span></td></tr>`).join('')||'<tr><td colspan="7">No check-ins found.</td></tr>';$('#result-count').textContent=rows.length?`Showing ${start+1}–${Math.min(start+10,rows.length)} of ${rows.length} check-ins`:'0 check-ins';$('#page-label').textContent=`Page ${page} of ${pages}`;$('#previous-page').disabled=page===1;$('#next-page').disabled=page===pages;}
async function load() {
  if (busy || !unlocked) return;
  busy = true;
  const token = generation;
  const gate = selectedGate;
  try {
    const data = await api(gate ? `/api/attendance?gate=${encodeURIComponent(gate)}` : "/api/attendance");
    if (token !== generation || gate !== selectedGate) return;
    tickets = data.tickets;
    renderScope(data);
    render();
    $("#updated").textContent = clock.format(new Date(data.generatedAt));
    $("#connection-status").textContent = "Connected · Updates every 10 seconds";
    $("#poll-label").textContent = "Live updates on";
  } catch (error) {
    if (token !== generation || gate !== selectedGate) return;
    if (error.status === 401) {
      lock();
    } else {
      $("#connection-status").textContent = "Could not refresh attendance. Retrying shortly.";
      $("#poll-label").textContent = "Reconnecting";
    }
  } finally {
    busy = false;
    if (unlocked && (token !== generation || gate !== selectedGate)) void load();
  }
}
$('#unlock-form').addEventListener('submit',async e=>{e.preventDefault();const b=e.currentTarget.querySelector('button');b.disabled=true;$('#login-error').textContent='';try{await api('/api/unlock',{pin:$('#station-pin').value});$('#station-pin').value='';unlocked=true;generation++;$('#lock-screen').hidden=true;await load();}catch(error){$('#login-error').textContent=error.message;}finally{b.disabled=false;}});
$('#lock-button').addEventListener('click',async()=>{try{await api('/api/logout',{});lock();}catch{$('#connection-status').textContent='Unable to lock. Please retry.';}});
$('#refresh').addEventListener('click',()=>{countdown=10;load();});$('#search').addEventListener('input',()=>{page=1;render();});$('#previous-page').addEventListener('click',()=>{page--;render();});$('#next-page').addEventListener('click',()=>{page++;render();});
setInterval(()=>{$('#live-clock').textContent=clock.format(new Date());if(unlocked&&!document.hidden){countdown--;if(countdown<=0){countdown=10;load();}}$('#countdown').textContent=countdown;},1000);lock();$('#live-clock').textContent=clock.format(new Date());

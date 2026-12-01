/* Keep search local so dates, names and addresses also work in the offline map. */
function attachCitySearch(buildings, places, addresses, choose) {
  const form=document.getElementById('search'),query=document.getElementById('query');
  const list=document.getElementById('matches'),message=document.getElementById('search-message');
  const abbreviations={drive:'dr',avenue:'ave',road:'rd',parkway:'pkwy',street:'st',boulevard:'blvd',lane:'ln',circle:'cir',court:'ct',terrace:'ter',highway:'hwy',freeway:'fwy',south:'s',north:'n',east:'e',west:'w',route:'rte'};
  const clean=s=>s.toLowerCase().replace(/&/g,' and ').replace(/['’]/g,'').replace(/[^a-z0-9]+/g,' ').trim().split(/\s+/).map(word=>abbreviations[word]||word).join(' ');
  const features=[...buildings.map(value=>({value,type:'Building'})),...places.map(value=>({value,type:value.type}))];
  for(const item of features)item.key=clean(item.value.name);
  const addressKeys=addresses.map(([name])=>clean(name));
  let displayed=[],active=-1;
  function close(){
    list.hidden=true;active=-1;query.setAttribute('aria-expanded','false');query.removeAttribute('aria-activedescendant');
  }
  function matches(text){
    const key=clean(text);if(!key)return [];
    const found=[];
    if(/^\d/.test(key)){
      for(let i=0;i<addressKeys.length;i++){
        if(addressKeys[i].startsWith(key)){
          const [name,x,y]=addresses[i];found.push({value:{name,x,y,type:'Address'},type:'Address',key:addressKeys[i]});
        }
      }
    }
    for(const f of features)if(f.key.includes(key))found.push(f);
    const rank=f=>f.key===key?0:f.key.startsWith(key+' ')?1:f.key.startsWith(key)?2:f.key.includes(' '+key)?3:4;
    found.sort((a,b)=>rank(a)-rank(b)||a.key.length-b.key.length||a.value.name.localeCompare(b.value.name));
    const used=new Set(),result=[];
    for(const entry of found){
      const id=entry.key+'|'+entry.type;
      if(used.has(id))continue;
      used.add(id);result.push(entry);if(result.length===7)break;
    }
    return result;
  }
  function accept(item){
    close();message.textContent='';query.value=item.value.name;query.blur();choose(item.value,item.type);
  }
  function show(){
    displayed=matches(query.value);active=-1;query.removeAttribute('aria-activedescendant');
    if(!displayed.length){close();message.textContent=query.value.trim()?'No local matches.':'';return;}
    message.textContent='';list.hidden=false;query.setAttribute('aria-expanded','true');
    list.replaceChildren(...displayed.map((item,i)=>{
      const button=document.createElement('button'),label=document.createElement('span'),type=document.createElement('small');
      label.textContent=item.value.name;type.textContent=item.type;button.type='button';button.tabIndex=-1;
      button.id='result-'+i;button.setAttribute('role','option');button.setAttribute('aria-selected','false');button.append(label,type);
      button.onpointerdown=e=>e.preventDefault();button.onclick=()=>accept(item);return button;
    }));
  }
  query.oninput=show;query.onfocus=()=>{if(query.value.trim())show();};
  query.onkeydown=e=>{
    if(e.key==='Escape'){close();message.textContent='';query.blur();return;}
    if(e.key!=='ArrowDown'&&e.key!=='ArrowUp')return;
    if(list.hidden)show();if(list.hidden)return;
    e.preventDefault();active=active<0?(e.key==='ArrowDown'?0:displayed.length-1):(active+(e.key==='ArrowDown'?1:-1)+displayed.length)%displayed.length;
    for(let i=0;i<list.children.length;i++)list.children[i].setAttribute('aria-selected',i===active);
    query.setAttribute('aria-activedescendant','result-'+active);list.children[active].scrollIntoView({block:'nearest'});
  };
  form.onsubmit=e=>{
    e.preventDefault();if(list.hidden)show();if(displayed.length)accept(displayed[active<0?0:active]);else query.focus();
  };
  document.addEventListener('pointerdown',e=>{if(!form.parentElement.contains(e.target)){close();message.textContent='';}});
  form.parentElement.addEventListener('focusout',e=>{if(!form.parentElement.contains(e.relatedTarget))close();});
}

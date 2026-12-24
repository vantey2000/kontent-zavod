'use strict';

// The same lake at sunrise and at night. Draw only when the view changes.
(() => {
  const view = document.getElementById('art');
  const g = view.getContext('2d', {willReadFrequently:true});
  if (!g) return;
  const tau = 2 * Math.PI;
  const night = {
    sky:['#101f39','#243d63','#605e83','#c48b84'],
    ridges:['#6a6380','#444d6b','#333c58','#192e43','#0b1c2a'],
    water:['#9f8491','#344960','#0b192a'], sun:'#ffedc9', haze:'#fcdaa444'
  };
  const morning = {
    sky:['#dedfd1','#f5e5c7','#ffc996','#f5ac77'],
    ridges:['#df9974','#c48564','#936953','#545952','#243d3c'],
    water:['#efb487','#8e8d77','#19343a'], sun:'#fff8d5', haze:'#fff0afad'
  };
  function draw() {
    const w = view.clientWidth, h = view.clientHeight;
    if (!w || !h) return;
    const compact = matchMedia('(max-width:820px)').matches;
    const dark = document.documentElement.dataset.theme === 'night';
    const colors = dark ? night : morning;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    view.width = Math.round(w * ratio);
    view.height = Math.round(h * ratio);
    g.setTransform(ratio,0,0,ratio,0,0);
    let seed = 221229;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const horizon = h * (compact ? .755 : .745);
    const sx = w * (compact ? .466 : .744);
    const sy = h * (compact ? .588 : .612);
    const r = Math.min(w * .075,h * .062);
    function gradient(y, end, stops) {
      const grad = g.createLinearGradient(0,y,0,end);
      stops.forEach((v,i) => grad.addColorStop(i / (stops.length-1), v));
      return grad;
    }
    function circle(x,y,size,c) {
      g.fillStyle = c;
      g.beginPath();
      g.arc(x,y,size,0,tau);
      g.fill();
    }
    g.fillStyle = gradient(0,horizon,colors.sky);
    g.fillRect(0,0,w,h);
    if (dark) {
      for (let i=0; i<w*h/620; i++) {
        const x=random()*w, y=random()*h*.61;
        g.globalAlpha=random()**2*.9*(1-y/h);
        circle(x,y,.2+random()*.95,'#fffced');
      }
      g.globalAlpha=1;
    }
    const glow = g.createRadialGradient(sx,sy,r,sx,sy,r*5);
    glow.addColorStop(0, colors.haze);
    glow.addColorStop(1, '#ffe8b000');
    circle(sx,sy,5*r,glow);
    circle(sx,sy,r*(dark?.77:1),colors.sun);
    // Flat streaks of light drift across the far hills.
    for (let i=0; i<190; i++) {
      const y=sy+(random()-.6)*h*.21;
      g.fillStyle=dark?'#ffe9dc0d':'#fff3d520';
      g.beginPath();
      g.ellipse(random()*w,y,w*random()*.22,random()*h*.0014,0,0,tau);
      g.fill();
    }
    const layers=[
      [.585,.61,.65,.585,.626,.55,.63,.694,.644,.604,.573],
      [.52,.56,.594,.628,.67,.632,.685,.666,.619,.572,.532],
      [.637,.621,.665,.637,.68,.703,.71,.67,.632,.651,.58],
      [.58,.635,.675,.699,.72,.731,.739,.724,.677,.632,.626],
      [.656,.69,.718,.738,.748,.76,.76,.753,.736,.695,.67]
    ];
    // Overlapping profiles, fractal detail and individual conifer silhouettes.
    layers.forEach((points,layer) => {
      const heightAt = (x) => {
        const t = Math.min(9.9999, x/w*10), n = Math.floor(t);
        const s = t-n;
        const a = points[n]*(1-s)+points[n+1]*s;
        const ripple = Math.sin(t*7+layer)*.004+Math.sin(t*13.8+layer)*.002+Math.sin(t*29+layer)*.0011;
        return h*(a + ripple + (compact?.06:0));
      };
      g.fillStyle=colors.ridges[layer];
      g.beginPath();
      g.moveTo(0,horizon);
      for (let x=0;x<=w;x++) g.lineTo(x,heightAt(x)+h*.003*random());
      g.lineTo(w,horizon);
      g.closePath();
      g.fill();
      if (layer >= 3) {
        const step = layer===4?1.9:1.2;
        for (let x=0; x<w; x+=step) {
          const y=heightAt(x)+h*.005;
          const size=(layer===4?.085:.029)*h*(.2+random()*.8)*Math.pow(Math.abs(x/w-.53)*2,1.8);
          g.beginPath();
          g.moveTo(x,y-size);
          for (let i=1;i<=9;i++) g.lineTo(x+size*i*.019*(.65+.65*random()), y-size+i/9*size);
          for (let i=9;i>=1;i--) g.lineTo(x-size*i*.019*(.65+.65*random()), y-size+i/9*size);
          g.fill();
        }
      }
    });
    g.fillStyle=gradient(horizon,h,colors.water);
    g.fillRect(0,horizon,w,h-horizon);
    // Fragmented reflections in the lake
    for (let i=0; i<1800; i++) {
      const t=random(), x=random()*w;
      const y=horizon+t*(h-horizon);
      const gap=Math.abs(x-sx)/w;
      const shore = gap>.06 && (x/w<.32-t*.7 || x/w>.79+t*.42);
      g.fillStyle=shore ? colors.ridges[4] : colors.sun;
      g.globalAlpha=shore?.14+random()*.12:random()*.14;
      g.fillRect(x,y,(2+random()*w*.063)*(.4+t),random()*1.5);
    }
    for (let i=0; i<210; i++) {
      const t=random(), dx=(random()-.5)*(1+t)*r;
      g.globalAlpha=(1-t)*random()*.67;
      g.fillStyle=colors.sun;
      g.fillRect(sx+dx-r*.24,horizon+t*h*.21,r*(.1+random()*.65),.3+random()*1.15);
    }
    g.globalAlpha=1;
    if (!compact) {
      g.strokeStyle=dark?'#e1cfc7':'#6d5243';
      g.lineWidth=1.2;
      for(const [x,y,size] of [[.206,.49,.012],[.153,.516,.015],[.259,.512,.008],[.124,.467,.009]]) {
        const d=w*size;
        g.beginPath();
        g.moveTo(x*w-d,y*h-d*.45);
        g.quadraticCurveTo(x*w-d*.5,y*h-d*.4,x*w,y*h);
        g.quadraticCurveTo(x*w+d*.15,y*h-d*.45,x*w+d,y*h-d*.75);
        g.stroke();
      }
    }
    g.fillStyle=gradient(horizon,h,compact?['#0b182929','#0b1b2ce6','#0c1a28fa']:['#10212700','#11252a69','#0d2028db']);
    g.fillRect(0,horizon,w,h-horizon);
    const pixels=g.getImageData(0,0,view.width,view.height);
    for(let i=0;i<pixels.data.length;i+=4) {
      const grain=(random()-.5)*12;
      for(let j=0;j<3;j++) pixels.data[i+j]+=grain;
    }
    g.putImageData(pixels,0,0);
  }
  let pending;
  function refresh() {
    cancelAnimationFrame(pending);
    pending=requestAnimationFrame(draw);
  }
  new ResizeObserver(refresh).observe(view);
  new MutationObserver(refresh).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  draw();
})();

'use strict';
// Isolated lab: same tested state machine as private candidate 1d307ff.
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
function eyeRatio(eye){
 if(!Array.isArray(eye)||eye.length!==6||eye.some(p=>!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)))return null;
 const width=dist(eye[0],eye[3]);if(width<1)return null;
 return (dist(eye[1],eye[5])+dist(eye[2],eye[4]))/(2*width);
}
function createGestureTrial({now=()=>performance.now(),choose=()=>1,timeoutMs=30000}={}){
 const required=choose();if(![1,2].includes(required)||!Number.isFinite(timeoutMs)||timeoutMs<=0)throw Error('Invalid trial parameters');
 const start=now();let last=-Infinity,baselineL=[],baselineR=[],phase='calibrate',openL=0,openR=0,blinkCount=0,closedFrames=0;
 const result=()=>({state:phase,required,blinkCount});
 function observe({leftEye,rightEye,faceCount=1,quality=0}={}){
  const at=now();
  if(phase==='passed'||phase==='expired')return result();
  if(at-start>=timeoutMs){phase='expired';return result()}
  if(at-last<45)return result();
  // If a mobile inference stalls while the eyes are closed, don't erase calibration or prior blinks.
  if(at-last>1800&&phase==='reopen'){phase='blink';closedFrames=0}
  last=at;
  const l=eyeRatio(leftEye),r=eyeRatio(rightEye);
  if(faceCount!==1||!Number.isFinite(quality)||quality<.25||l===null||r===null||Math.abs(l-r)>.24){
   if(phase==='calibrate'){baselineL=[];baselineR=[]}
   return result();
  }
  const ratio=(l+r)/2;
  if(phase==='calibrate'){
   if(l<.10||r<.10||l>.68||r>.68){baselineL=[];baselineR=[];return result()}
   baselineL.push(l);baselineR.push(r);
   if(baselineL.length>=4){
    const median=a=>{a=a.slice().sort((x,y)=>x-y);return(a[1]+a[2])/2};
    openL=median(baselineL);openR=median(baselineR);baselineL=[];baselineR=[];phase='blink';
   }
  }else {
   const nl=l/openL,nr=r/openR,mean=(nl+nr)/2;
   if(phase==='blink'){
    // Allow a partial closure on one eye if the combined eye aspect ratio clearly drops.
    if((nl<.88&&nr<.88)||mean<.76){closedFrames++;phase='reopen'}
   }else if(phase==='reopen'){
    if(mean>.90&&nl>.70&&nr>.70){
     blinkCount++;closedFrames=0;phase=blinkCount>=required?'passed':'blink';
    }
   }
  }
  return result();
 }
 return {required,observe};
}
async function run({sample,progress=()=>{},active=()=>true,now=()=>performance.now(),pause=ms=>new Promise(r=>setTimeout(r,ms)),choose=()=>1,timeoutMs=30000}){
 const start=now(),trial=createGestureTrial({now,choose,timeoutMs});
 while(active()&&now()-start<timeoutMs){
  const remaining=timeoutMs-(now()-start);let timer;
  try{
   const reading=await Promise.race([Promise.resolve().then(sample),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Teste de movimento inconclusivo.')),Math.max(1,remaining))})]);
   if(!active()||now()-start>=timeoutMs)break;
   const outcome=trial.observe(reading);
   if(outcome.state==='passed'){progress('Movimento identificado — teste de laboratório.');return true}
   if(outcome.state==='expired')break;
   progress(outcome.state==='calibrate'?'Centralize o rosto, mantenha os olhos abertos e espere a calibração.':outcome.state==='reopen'?'Abra os olhos para confirmar a piscada.':outcome.state==='passed'?'Movimento identificado.':'Piscar uma vez, devagar, e abrir os olhos.');
  }finally{clearTimeout(timer)}
  await pause(20);
 }
 throw Error('Tempo esgotado sem confirmar a piscada. Mantenha o rosto centralizado, olhe para a câmera e pisque quando a página solicitar.');
}
if(typeof module!=='undefined'&&module.exports){module.exports={createGestureTrial,run};}
else {
 const video=document.querySelector('#camera'),status=document.querySelector('#status'),result=document.querySelector('#result'),startButton=document.querySelector('#start'),stopButton=document.querySelector('#stop');
 let stream=null,active=false,models;
 function release(){stream?.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null;}
 stopButton.addEventListener('click',()=>{active=false;release();status.textContent='Cancelamento solicitado.';});
 window.addEventListener('pagehide',()=>{active=false;release()});
 startButton.addEventListener('click',async()=>{
  if(active)return;active=true;startButton.disabled=true;stopButton.disabled=false;result.textContent='';let time;
  try{
   if(location.protocol!=='https:'&&!['127.0.0.1','localhost','[::1]'].includes(location.hostname))throw Error('Abra o laboratório pelo endereço HTTPS autorizado.');
   if(!navigator.mediaDevices?.getUserMedia||!window.faceapi)throw Error('Câmera ou biblioteca indisponível. Use o servidor local.');
   status.textContent='Carregando modelos locais…';
   if(!models)models=Promise.all([faceapi.nets.tinyFaceDetector.loadFromUri('./assets/model'),faceapi.nets.faceLandmark68TinyNet.loadFromUri('./assets/model')]).catch(e=>{models=null;throw e});
   await models;if(!active)throw Error('Cancelado.');
   status.textContent='Permita o acesso à câmera…';
   stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'user'},width:{ideal:640},height:{ideal:480}},audio:false});
   if(!active)throw Error('Cancelado.');video.srcObject=stream;await video.play();time=performance.now();
   await run({active:()=>active,progress:text=>{status.textContent=text},sample:async()=>{
    if(video.readyState<2||!video.videoWidth)return{faceCount:0};
    const found=await faceapi.detectAllFaces(video,new faceapi.TinyFaceDetectorOptions({inputSize:160,scoreThreshold:.25})).withFaceLandmarks(true);
    if(found.length!==1)return{faceCount:found.length};const x=found[0];
    return{faceCount:1,quality:x.detection.score,leftEye:x.landmarks.getLeftEye(),rightEye:x.landmarks.getRightEye()};
   }});
   result.textContent='Movimento identificado em '+((performance.now()-time)/1000).toFixed(1)+' s. Não equivale a presença autenticada.';
  }catch(e){
   if(!active){result.textContent='Teste cancelado.';}
   else if(e?.name==='NotFoundError'||e?.name==='DevicesNotFoundError'){result.textContent='Não encontrei uma câmera neste navegador. Abra este link no Chrome do celular e confira se o aparelho tem câmera disponível.';}
   else if(e?.name==='NotAllowedError'||e?.name==='PermissionDeniedError'){result.textContent='O acesso à câmera foi bloqueado. No Chrome, permita a câmera para este site e tente novamente.';}
   else if(e?.name==='NotReadableError'||e?.name==='TrackStartError'){result.textContent='A câmera está ocupada por outro aplicativo. Feche outros apps que usam a câmera e tente novamente.';}
   else {result.textContent='Não consegui iniciar o teste: '+(e?.message||'erro inesperado')+'. Confira a permissão da câmera no Chrome.';}
   status.textContent='Encerrou o teste.'
  }
  finally{active=false;release();startButton.disabled=false;stopButton.disabled=true;}
 });
}

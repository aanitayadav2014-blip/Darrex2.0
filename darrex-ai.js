(() => {
  const launcher=document.createElement("button");
  launcher.id="darrexAiLauncher";launcher.type="button";launcher.textContent="✦ DARREX AI";
  launcher.setAttribute("aria-expanded","false");launcher.setAttribute("aria-controls","darrexAiPanel");
  const panel=document.createElement("section");panel.id="darrexAiPanel";panel.setAttribute("aria-label","DARREX AI assistant");
  panel.innerHTML=`<header id="darrexAiHead"><div><strong>✦ DARREX AI</strong><small>AI assistant · online when configured</small></div><button id="darrexAiClose" type="button" aria-label="Close chat">×</button></header>
  <div id="darrexAiMessages" aria-live="polite"><div class="darrex-ai-msg bot">Hello! I'm DARREX AI. Ask me about DARREX, websites, technology or your project.</div></div>
  <div id="darrexAiStatus" role="status"></div>
  <form id="darrexAiForm"><input id="darrexAiInput" maxlength="2000" autocomplete="off" placeholder="Ask me something…" aria-label="Your message" required><button id="darrexAiSend" type="submit" aria-label="Send message">➤</button></form>
  <div id="darrexAiTools"><button id="darrexAiMic" type="button">🎙 Speak</button><button id="darrexAiStop" type="button">■ Stop voice</button></div>`;
  document.body.append(launcher,panel);
  const $=id=>document.getElementById(id),messages=$("darrexAiMessages"),form=$("darrexAiForm"),input=$("darrexAiInput");
  let history=[],busy=false,recognition=null;
  function add(text,who){const node=document.createElement("div");node.className=`darrex-ai-msg ${who}`;node.textContent=text;messages.append(node);messages.scrollTop=messages.scrollHeight;}
  function toggle(open){panel.classList.toggle("open",open);launcher.setAttribute("aria-expanded",String(open));if(open)input.focus();}
  launcher.addEventListener("click",()=>toggle(!panel.classList.contains("open")));
  $("darrexAiClose").addEventListener("click",()=>{toggle(false);window.speechSynthesis?.cancel();});
  $("darrexAiStop").addEventListener("click",()=>{if("speechSynthesis"in window)speechSynthesis.cancel();});
  function speak(text){if(!("speechSynthesis"in window))return;speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(text);u.lang="en-IN";speechSynthesis.speak(u);}
  async function send(message){
    if(busy)return;busy=true;$("darrexAiSend").disabled=true;$("darrexAiStatus").textContent="Thinking…";add(message,"user");
    try{
      const response=await fetch("/api/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message,history:history.slice(-8)})}).catch(()=>null);
      if(!response||response.status===404||response.status===405)throw new Error("DARREX AI is not connected on this website yet. It needs Vercel and a Gemini API key.");
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||"The assistant could not reply. Please try again.");
      const answer=String(data.reply||"I couldn't generate a response.");add(answer,"bot");
      history.push({role:"user",parts:[{text:message}]},{role:"model",parts:[{text:answer}]});history=history.slice(-8);speak(answer);$("darrexAiStatus").textContent="";
    }catch(err){add(err.message||"Connection error. Please try again.","bot");$("darrexAiStatus").textContent="Check that the AI backend is deployed and configured.";}
    finally{busy=false;$("darrexAiSend").disabled=false;}
  }
  form.addEventListener("submit",e=>{e.preventDefault();const m=input.value.trim();if(!m)return;input.value="";send(m);});
  $("darrexAiMic").addEventListener("click",()=>{
    const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
    if(!SR){$("darrexAiStatus").textContent="Voice input is not supported in this browser. Try Chrome.";return;}
    if(recognition)recognition.stop();recognition=new SR();recognition.lang="en-IN";recognition.interimResults=false;
    $("darrexAiStatus").textContent="Listening…";
    recognition.onresult=e=>{input.value=e.results[0][0].transcript;$("darrexAiStatus").textContent="Voice captured. Press send to ask.";input.focus();};
    recognition.onerror=()=>{$("darrexAiStatus").textContent="Microphone unavailable or permission denied.";};
    recognition.onend=()=>{recognition=null;};recognition.start();
  });
})();
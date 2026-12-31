// DARREX Dev editor (works without login)
const DEFAULT = "<h1>Hello DARREX</h1>\n<button onclick=\"this.textContent='It works'\">Tap me</button>";
const code = $("code"), out = $("devOut");
const store = v => { try { localStorage.setItem("code", v); } catch {} };
try { code.value = localStorage.getItem("code") ?? DEFAULT; } catch { code.value = DEFAULT; }
// Sends console messages and errors from the sandbox back to this page.
const HOOK = `<script>(()=>{const send=a=>parent.postMessage({dev:a.map(String).join(" ")},"*");
console.log=(...a)=>send(a);console.error=(...a)=>send(["Error:",...a]);
onerror=(m,s,l)=>send(["Error: "+m+" (line "+l+")"]);})()<\/script>`;
// The hook stays on one line so error line numbers match the editor.
const page = src => { const d = src.match(/^\s*<!doctype[^>]*>/i)?.[0] || "<!DOCTYPE html>";
  return d + HOOK.replace(/\n/g, "") + src.replace(/^\s*<!doctype[^>]*>/i, ""); };
addEventListener("message", e => {
  if (e.source === $("preview").contentWindow && typeof e.data?.dev === "string")
    out.textContent = (out.textContent + e.data.dev + "\n").slice(-4000);
});
code.oninput = () => store(code.value);
$("run").onclick = () => {
  // Keep the preview sandboxed: allow-scripts only, never allow-same-origin.
  out.textContent = ""; $("preview").srcdoc = page(code.value); store(code.value);
};
$("resetCode").onclick = () => {
  if (!confirm("Replace your code with the example?")) return;
  code.value = DEFAULT; store(DEFAULT); $("run").click();
};

// Used until Supabase keys are added: the Diary saves notes on this device only.
function deviceDiary() {
  const read = () => JSON.parse(localStorage.getItem("darrex-notes") || "[]");
  const from = () => {
    let op = "get", row, id;
    const q = {
      select: () => q, order: () => q, limit: () => q,
      insert: r => (op = "add", row = r, q), update: r => (op = "set", row = r, q),
      delete: () => (op = "del", q), eq: (_, v) => (id = v, q),
      then(done) {
        try {
          let list = read(), data;
          if (op === "add") list.unshift({ id: Date.now(), ...row });
          if (op === "set") data = list.filter(n => n.id === id).map(n => Object.assign(n, row));
          if (op === "del") list = list.filter(n => n.id !== id);
          if (op !== "get") localStorage.setItem("darrex-notes", JSON.stringify(list));
          else data = list.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
          done({ data, error: null });
        } catch (error) { done({ error }); }
      }
    };
    return q;
  };
  // Show only the Diary part of the account area.
  $("dash").hidden = false;
  $("who").textContent = "Your notes are saved only in this browser, on this device. They are not encrypted or backed up.";
  $("logout").hidden = true;
  let after = false;
  for (const part of $("dash").children) {
    if (part.id === "notes") { after = true; continue; }
    if (after && part.id !== "appStatus") part.hidden = true;
  }
  document.querySelector("#account h2").textContent = "Darrex Diary";
  $("offline").textContent = "Write a note below. Accounts and Cloud are coming soon.";
  document.querySelector("#products > p").textContent = "Early versions: Diary and Dev work now. Cloud and accounts are coming soon.";
  const cloud = document.querySelector(".open-cloud");
  cloud?.replaceWith(Object.assign(document.createElement("p"), { textContent: "Not connected yet: Cloud needs a Supabase database." }));
  return { from, auth: { onAuthStateChange: f => f("LOCAL", { user: { id: "device" } }) },
    storage: { from: () => ({ list: async () => ({ data: [] }) }) } };
}

(() => {
  const client = db() || deviceDiary();
  const BUCKET = "darrex-cloud", LIMIT = 100 * 1048576, MAX_FILE = 25 * 1048576;
  let dirty = false, user = null, notes = [], editing = null, used = 0, currentFolder = "";
  const say = t => { $("appStatus").textContent = t; };
  const make = (tag, text, parent) => {
    const n = document.createElement(tag); n.textContent = text; parent.append(n); return n;
  };
  const button = (text, parent, action) => {
    const b = make("button", text, parent);
    b.type = "button"; b.className = "btn ghost"; b.onclick = action; return b;
  };
  const cleanFolder = value => String(value || "").replace(/\\/g, "/")
    .split("/").map(x => x.trim().replace(/[^\w .-]/g, "_").slice(0, 40))
    .filter(Boolean).slice(0, 5).join("/");

  const keep = !db(), FIELDS = ["nTitle", "nFolder", "nBody"];
  let draft = null;
  try { if (keep) draft = JSON.parse(localStorage.getItem("darrex-draft")); } catch {}

  function drawNotes() {
    const q = $("nSearch").value.toLowerCase();
    $("notes").replaceChildren();
    const found = notes.filter(n => (n.folder + " " + n.title + " " + n.body).toLowerCase().includes(q));
    if (!found.length) make("p", notes.length ? "No notes match." : "No notes yet. Write your first one above.", $("notes"));
    for (const n of found) {
      const card = make("article", "", $("notes")); card.className = "card";
      make("h3", n.title, card);
      make("p", "Folder: " + n.folder, card);
      make("p", n.body.slice(0, 120), card);
      button("Edit", card, () => {
        if (dirty && !confirm("Discard your unsaved changes?")) return;
        dirty = false; editing = n.id; $("nTitle").value = n.title; $("nFolder").value = n.folder;
        $("nBody").value = n.body; $("nTitle").focus();
      });
      button("Delete", card, async () => {
        if (!confirm("Delete this note?")) return;
        try {
          const { error } = await client.from("notes").delete().eq("id", n.id);
          say(error ? "Note not deleted." : "Note deleted.");
          if (!error && editing === n.id) $("noteForm").reset();
          if (!error) await loadNotes();
        } catch { say("Could not delete the note. Try again."); }
      });
    }
  }
  async function loadNotes() {
    const owner = user?.id;
    if (!owner) return;
    try {
      const { data, error } = await client.from("notes").select("id,title,folder,body,updated_at").order("updated_at", { ascending: false }).limit(500);
      if (user?.id !== owner) return;
      if (error) return say("Could not load notes. Check your database setup and access policies.");
      notes = data || []; drawNotes();
    } catch { say("Could not load notes. Check your connection."); }
  }
  $("nSearch").oninput = drawNotes;
  $("noteForm").onreset = () => {
    editing = null; dirty = false;
    try { if (keep) localStorage.removeItem("darrex-draft"); } catch {}
  };
  $("noteForm").oninput = () => {
    dirty = true;
    try { if (keep) localStorage.setItem("darrex-draft", JSON.stringify({ editing, values: FIELDS.map(id => $(id).value) })); } catch {}
  };
  addEventListener("beforeunload", e => { if (dirty) e.preventDefault(); });
  $("noteForm").onsubmit = async e => {
    e.preventDefault();
    const row = { title: $("nTitle").value.trim(), folder: $("nFolder").value.trim() || "General", body: $("nBody").value, updated_at: new Date().toISOString() };
    if (!row.title) return say("Enter a title.");
    const save = e.submitter || e.target.querySelector("button");
    if (save) save.disabled = true;
    try {
      const result = editing ? await client.from("notes").update(row).eq("id", editing).select("id") : await client.from("notes").insert(row);
      if (save) save.disabled = false;
      if (result.error || (editing && !result.data?.length)) return say("Note not saved. Your text is still here.");
      $("noteForm").reset(); say("Note saved."); await loadNotes();
    } catch {
      if (save) save.disabled = false;
      say("Could not save the note. Your text is still here.");
    }
  };

  function folderPath() {
    $("cloudPath").textContent = "Current folder: /" + (currentFolder ? currentFolder + "/" : "");
  }
  async function loadFiles() {
    const owner = user?.id;
    if (!owner) return;
    folderPath();
    const path = owner + (currentFolder ? "/" + currentFolder : "");
    try {
      const { data, error } = await client.storage.from(BUCKET).list(path, { limit: 1000, sortBy: { column: "name", order: "asc" } });
      if (user?.id !== owner) return;
      if (error) return say("Could not load files. Check your Cloud bucket and storage policies.");
      $("files").replaceChildren();
      // Usage is an estimate; the database trigger is the authoritative quota check.
      // Count files in every folder level, not only the first one.
      const sizeOf = async prefix => {
        const { data: items, error: listError } = await client.storage.from(BUCKET).list(prefix, { limit: 1000 });
        if (listError) throw listError;
        let total = 0;
        for (const item of items || []) total += item.id ? Number(item.metadata?.size || 0) : await sizeOf(prefix + "/" + item.name);
        return total;
      };
      const total = await sizeOf(owner);
      if (user?.id !== owner) return;
      used = total;
      for (const f of data || []) {
        if (!f.id) {
          const card = make("article", "", $("files")); card.className = "card";
          make("h3", "📁 " + f.name, card);
          button("Open folder", card, () => {
            currentFolder = cleanFolder([currentFolder, f.name].filter(Boolean).join("/"));
            $("cloudFolder").value = currentFolder; loadFiles();
          });
          continue;
        }
        const size = Number(f.metadata?.size || 0), objectPath = path + "/" + f.name;
        const card = make("article", "", $("files")); card.className = "card";
        make("h3", f.name.replace(/^\d+_/, ""), card).style.overflowWrap = "anywhere";
        make("p", (size / 1048576).toFixed(2) + " MB", card);
        button("Download", card, async () => {
          try {
            const { data: signed, error: signError } = await client.storage.from(BUCKET).createSignedUrl(objectPath, 60, { download: f.name.replace(/^\d+_/, "") });
            if (signError || !signed?.signedUrl) return say("Download failed. Try again.");
            location.assign(signed.signedUrl);
          } catch { say("Download failed. Check your connection."); }
        });
        button("Delete", card, async () => {
          if (!confirm("Delete this file permanently?")) return;
          try {
            const { error: removeError } = await client.storage.from(BUCKET).remove([objectPath]);
            say(removeError ? "File not deleted." : "File deleted.");
            if (!removeError) await loadFiles();
          } catch { say("Could not delete the file. Try again."); }
        });
      }
      $("meter").value = Math.min(used, LIMIT);
      $("usage").textContent = `Storage used: ${(used / 1048576).toFixed(2)} MB of 100 MB`;
    } catch { say("Could not load Cloud files. Check your connection."); }
  }
  $("cloudUp").onclick = () => {
    currentFolder = currentFolder.split("/").slice(0, -1).join("/");
    $("cloudFolder").value = currentFolder; loadFiles();
  };
  $("cloudFolder").addEventListener("change", () => {
    currentFolder = cleanFolder($("cloudFolder").value);
    $("cloudFolder").value = currentFolder; loadFiles();
  });
  $("upload").onclick = async () => {
    const file = $("file").files[0];
    if (!file) return say("Choose a file first.");
    if (file.size > MAX_FILE) return say("This file is larger than 25 MB.");
    if (used + file.size > LIMIT) return say("Not enough space. Delete a file first.");
    $("upload").disabled = true; say("Uploading…");
    const safe = file.name.replace(/[^\w.\- ]/g, "_").slice(-100) || "upload";
    const destination = `${user.id}/${currentFolder ? currentFolder + "/" : ""}${Date.now()}_${safe}`;
    try {
      const { error } = await client.storage.from(BUCKET).upload(destination, file, { upsert: false, cacheControl: "3600" });
      if (error) say(error.message?.includes("Storage limit") ? "Your 100 MB storage limit has been reached." : "Upload failed. Check your connection and storage policies.");
      else { $("file").value = ""; say("Upload complete."); await loadFiles(); }
    } catch { say("Upload failed. Try again."); }
    finally { $("upload").disabled = false; }
  };

  $("profile").onsubmit = async e => {
    e.preventDefault();
    const password = $("pPass").value;
    if (password && password.length < 8) return say("Use at least 8 characters for the new password.");
    try {
      const change = { data: { name: $("pName").value.trim() } };
      if (password) change.password = password;
      const { error } = await client.auth.updateUser(change);
      $("pPass").value = ""; say(error ? error.message : "Profile saved.");
    } catch { say("Profile could not be saved. Try again."); }
  };

  client.auth.onAuthStateChange((_, session) => {
    const next = session?.user || null;
    if (next?.id === user?.id) return;
    user = next; notes = []; used = 0; currentFolder = "";
    $("notes").replaceChildren(); $("files").replaceChildren();
    $("noteForm").reset(); $("profile").reset(); $("nSearch").value = "";
    $("file").value = ""; $("cloudFolder").value = ""; folderPath(); say("");
    $("pName").value = user?.user_metadata?.name || "";
    if (user) setTimeout(() => { loadNotes(); loadFiles(); }, 0);
  });
  if (draft) {
    editing = draft.editing;
    FIELDS.forEach((id, i) => { $(id).value = draft.values[i]; });
    $("noteForm").oninput();
  }

  // Messages close after 5 seconds, or when tapped.
  for (const id of ["appStatus", "aStatus"]) {
    const box = $(id);
    let timer;
    box.onclick = () => { box.textContent = ""; };
    new MutationObserver(() => {
      clearTimeout(timer);
      if (box.textContent && !box.textContent.endsWith("…")) timer = setTimeout(box.onclick, 5000);
    }).observe(box, { childList: true });
  }
})();

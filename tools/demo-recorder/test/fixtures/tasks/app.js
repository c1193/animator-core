// A tiny task list. ?case=<name> picks the starting state; every load starts from the seed.
(function () {
  localStorage.clear();
  sessionStorage.clear();
  const params = new URLSearchParams(location.search);
  const kase = params.get("case") || "add-task";
  const tasks = window.SEED.tasks.map((t) => ({ ...t }));
  let nextId = tasks.length + 1;

  const list = document.querySelector(".list");
  const input = document.querySelector(".field");
  const panel = document.querySelector(".details");
  const empty = document.querySelector(".empty");

  function row(task, index, isNew) {
    const el = document.createElement("div");
    el.className = isNew ? "row new" : "row";
    el.dataset.demo = `task-${task.id}`;
    el.style.top = `${index * 96}px`;
    el.innerHTML = `<span class="dot"></span><span class="title"></span><button class="open" data-demo="open-${task.id}">Details</button>`;
    el.querySelector(".title").textContent = task.title;
    el.querySelector(".open").addEventListener("click", () => openDetails(task.id));
    return el;
  }

  function render() {
    list.replaceChildren(...tasks.map((t, i) => row(t, i, false)));
  }

  function openDetails(id) {
    const task = tasks.find((t) => t.id === id);
    panel.querySelector(".d-title").textContent = task.title;
    panel.querySelector(".d-note").textContent = task.note;
    panel.querySelector(".d-due").textContent = task.due;
    for (const r of list.children) r.classList.toggle("active", r.dataset.demo === `task-${id}`);
    empty.style.visibility = "hidden";
    panel.classList.add("open");
    panel.setAttribute("aria-hidden", "false");
  }

  function closeDetails() {
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden", "true");
    for (const r of list.children) r.classList.remove("active");
    setTimeout(() => { empty.style.visibility = "visible"; }, 250);
  }

  function addTask() {
    const title = input.value.trim();
    if (!title) return;
    const task = { id: nextId++, title, note: "Added just now.", due: "No due date" };
    input.value = "";
    input.blur(); // no caret left blinking in the recording
    // A pretend save that takes 300 ms (a timer, so the recorder's clock decides when it lands).
    addButton.textContent = "Saving";
    setTimeout(() => {
      tasks.push(task);
      list.appendChild(row(task, tasks.length - 1, true));
      addButton.textContent = "Add";
    }, 300);
  }

  const addButton = document.querySelector(".add");
  addButton.addEventListener("click", addTask);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") addTask(); });
  document.querySelector(".close").addEventListener("click", closeDetails);

  render();
  if (kase === "spinner") {
    // A page that never settles: an endless loading indicator (the contract forbids these; the tests need one).
    const s = document.createElement("span");
    s.className = "spinner";
    document.querySelector(".bar").appendChild(s);
  }
})();

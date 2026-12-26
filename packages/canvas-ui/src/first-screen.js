/* global THEME */
/**
 * The screen before the program: `scripts/first-screen.ts` writes it into the
 * page. It shows nothing but the background for two seconds, then says what
 * happens. When the program does not arrive it loads the page again by itself,
 * as soon as the server answers. The program ends it with `siderealStarted`.
 *
 * Plain old JavaScript, so a browser that is too old for the game can still say so.
 */
(function () {
  var theme = THEME,
    colors = theme.colors,
    TRIES = "sidereal.first.tries",
    page = document.documentElement,
    canvas,
    title = "",
    text = "",
    button,
    done = false,
    failed = false,
    timers = [];

  /** Loads of this tab that failed in a row. Without storage: no more by itself. */
  function tries(next) {
    try {
      if (next !== undefined) sessionStorage.setItem(TRIES, String(next));
      return Number(sessionStorage.getItem(TRIES));
    } catch {
      return 9;
    }
  }
  function again() {
    tries(0);
    location.reload();
  }
  function draw() {
    if (!canvas) return;
    var w = window.innerWidth,
      h = window.innerHeight,
      ratio = window.devicePixelRatio || 1,
      c = canvas.getContext("2d"),
      wide = Math.min(420, w - 40),
      y = Math.round(h * 0.42),
      lines = [""];
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    c.scale(ratio, ratio);
    c.fillStyle = colors.background;
    c.fillRect(0, 0, w, h);
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = colors.text;
    c.font = "600 " + theme.title + "px " + theme.fonts.title;
    c.fillText(title, w / 2, y, wide);
    c.font = theme.body + "px " + theme.fonts.body;
    text.split(" ").forEach(function (word) {
      var line = (lines[lines.length - 1] + " " + word).trim();
      if (c.measureText(line).width > wide) lines.push(word);
      else lines[lines.length - 1] = line;
    });
    c.fillStyle = colors.textSecondary;
    y += 34;
    lines.forEach(function (line) {
      c.fillText(line, w / 2, y);
      y += 22;
    });
    if (!button) return;
    button = { x: w / 2 - 80, y: y + 10, w: 160, h: theme.touch };
    c.fillStyle = colors.raised;
    c.fillRect(button.x, button.y, button.w, button.h);
    c.strokeStyle = colors.primary;
    c.strokeRect(button.x + 0.5, button.y + 0.5, button.w - 1, button.h - 1);
    c.fillStyle = colors.text;
    c.font = "600 " + theme.label + "px " + theme.fonts.body;
    c.fillText("Load again", w / 2, button.y + button.h / 2 + 1);
  }
  function overButton(event) {
    return (
      button &&
      event.clientX >= button.x &&
      event.clientX <= button.x + button.w &&
      event.clientY >= button.y &&
      event.clientY <= button.y + button.h
    );
  }
  function say(newTitle, newText, withButton) {
    if (done) return;
    title = newTitle;
    text = newText;
    button = withButton ? {} : undefined;
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.style.cssText =
        "position:fixed;left:0;top:0;width:100%;height:100%;display:block;outline:0";
      canvas.tabIndex = 0;
      canvas.onclick = function (event) {
        if (overButton(event)) again();
      };
      canvas.onmousemove = function (event) {
        canvas.style.cursor = overButton(event) ? "pointer" : "default";
      };
      canvas.onkeydown = function (event) {
        if (button && (event.key === "Enter" || event.key === " ")) again();
      };
      (document.body || page).appendChild(canvas);
    }
    canvas.setAttribute("role", button ? "button" : "status");
    canvas.setAttribute(
      "aria-label",
      title + ". " + text + (button ? " Press Enter to load again." : ""),
    );
    draw();
    if (button) canvas.focus();
  }
  function stop(newTitle, newText, withButton) {
    failed = true;
    timers.forEach(clearTimeout);
    say(newTitle, newText, withButton);
  }

  /** Loads the page again, but only from a server that answers: a browser that is
   * offline would show its own error page and stay there. */
  function askServer() {
    var ask = new XMLHttpRequest(),
      later = function () {
        say(
          "No connection to the game",
          "It goes on by itself when the connection is back.",
          true,
        );
        setTimeout(askServer, 4000);
      };
    ask.open("GET", "/");
    ask.timeout = 10000;
    ask.onerror = ask.ontimeout = later;
    ask.onload = function () {
      if (ask.status !== 200) return later();
      tries(tries() + 1);
      location.reload();
    };
    ask.send();
  }
  function didNotArrive() {
    var before = tries();
    // In case a difference to an older file failed: whole files for ten minutes.
    document.cookie = "whole=1;path=/;max-age=600;samesite=strict";
    if (before >= 3)
      return stop(
        "The game did not arrive",
        "Check your connection and load the page again.",
        true,
      );
    stop("Loading the game", "A part did not arrive. Trying again.", false);
    setTimeout(askServer, 1000 * Math.pow(2, before));
  }
  function onError(event) {
    var from = event.target;
    if (failed) return;
    if (from && from.tagName === "SCRIPT") {
      if (from.type === "module") didNotArrive();
    } else if (String(event.filename).indexOf("/assets/") >= 0)
      stop(
        "The game could not start",
        "Load the page again. If that does not help, use a current Chrome, Edge, Firefox or Safari.",
        true,
      );
  }

  window.siderealStarted = function () {
    done = true;
    timers.forEach(clearTimeout);
    window.removeEventListener("error", onError, true);
    window.removeEventListener("resize", draw);
    if (canvas) canvas.parentNode.removeChild(canvas);
    if (!failed) tries(0);
  };
  page.style.background = colors.background;
  if (
    !window.HTMLScriptElement ||
    !HTMLScriptElement.supports ||
    !HTMLScriptElement.supports("importmap")
  )
    return stop(
      "This browser is too old for the game",
      "Use a current Chrome, Edge, Firefox or Safari.",
      false,
    );
  window.addEventListener("error", onError, true);
  window.addEventListener("resize", draw);
  // The page was loaded again: the message stays on the screen.
  if (tries()) say("Loading the game", "Trying again.", false);
  timers.push(
    setTimeout(function () {
      say("Loading the game", "", false);
    }, 2000),
    setTimeout(function () {
      say("Loading the game", "This takes longer than usual.", true);
    }, 20000),
  );
})();

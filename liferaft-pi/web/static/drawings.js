// Some drawings under the steps move. Each of those can be paused, and on a
// phone that asks for less movement it starts stopped, on its first frame.
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

for (const figure of document.querySelectorAll("figure.drawing")) {
  const svg = figure.querySelector("svg");
  if (!svg?.querySelector("animate, animateTransform")) continue;
  const button = document.createElement("button");
  button.type = "button";
  const say = () => (button.textContent = svg.animationsPaused() ? figure.dataset.play : figure.dataset.pause);
  button.addEventListener("click", () => {
    if (svg.animationsPaused()) svg.unpauseAnimations();
    else svg.pauseAnimations();
    say();
  });
  if (calm) {
    svg.pauseAnimations();
    svg.setCurrentTime(0);
  }
  say();
  figure.append(button);
}

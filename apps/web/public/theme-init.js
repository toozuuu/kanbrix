// Apply the saved appearance before the first paint, including the prerendered home page.
(() => {
  let preference;
  try {
    preference = localStorage.getItem("kanbrix-theme");
    if (preference === null) {
      // Migrate the pre-rename key.
      preference = localStorage.getItem("rusttrack-theme");
      if (preference !== null) {
        localStorage.setItem("kanbrix-theme", preference);
        localStorage.removeItem("rusttrack-theme");
      }
    }
  } catch {
    // Storage can be unavailable in restricted browsing sessions.
  }
  const dark = preference === "dark" ||
    (preference !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.add(dark ? "dark" : "light");
  const themeColor = dark ? "#12161c" : "#f2f5f8";
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
    meta.setAttribute("content", themeColor);
  });
  try {
    const scale = localStorage.getItem("kanbrix-font-scale");
    if (scale === "compact" || scale === "default" || scale === "comfortable" || scale === "large") {
      document.documentElement.dataset.fontScale = scale;
    }
  } catch {
    // Storage can be unavailable in restricted browsing sessions.
  }
})();

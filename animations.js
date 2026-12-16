/* ==========================================================================
   KiraKedai — Lightweight Native UI Transitions, Splash & Auth Modal Controls
   Zero external library overhead (Native Web Animations API + Native Scroll)
   ========================================================================== */
(function () {
  "use strict";

  const prefersReducedMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function nativeAnimate(el, keyframes, options) {
    if (!el || prefersReducedMotion || typeof el.animate !== "function") return null;
    try {
      return el.animate(keyframes, options);
    } catch {
      return null;
    }
  }

  function runSplashScreen() {
    const splash = document.getElementById("splashScreen");
    const bar = document.getElementById("splashBarFill");
    if (!splash || splash.dataset.done === "1") return;

    const finishSplash = () => {
      if (splash.dataset.done === "1") return;
      splash.dataset.done = "1";
      splash.style.transition = "opacity 0.2s ease";
      splash.style.opacity = "0";
      setTimeout(() => {
        splash.style.display = "none";
      }, 210);
    };

    if (bar) {
      bar.style.transition = "width 0.22s ease-out";
      bar.style.width = "100%";
    }
    setTimeout(finishSplash, 180);
  }

  function initHorizontalHomeScroll() {
    const tracks = document.querySelectorAll(
      "#view-dashboard .kpi-grid, #view-dashboard #channelBreakdown, #view-dashboard #salesPeriodSummary"
    );
    tracks.forEach((track) => {
      if (track.dataset.hScrollBound === "1") return;
      track.dataset.hScrollBound = "1";

      track.addEventListener(
        "wheel",
        (e) => {
          if (track.scrollWidth <= track.clientWidth) return;
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            e.preventDefault();
            track.scrollLeft += e.deltaY;
          }
        },
        { passive: false }
      );

      let isDown = false;
      let startX = 0;
      let scrollLeft = 0;
      track.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "touch") return;
        isDown = true;
        startX = e.pageX - track.offsetLeft;
        scrollLeft = track.scrollLeft;
        track.style.cursor = "grabbing";
      });
      window.addEventListener("pointerup", () => {
        if (!isDown) return;
        isDown = false;
        track.style.cursor = "grab";
      });
      track.addEventListener("pointermove", (e) => {
        if (!isDown) return;
        const x = e.pageX - track.offsetLeft;
        track.scrollLeft = scrollLeft - (x - startX) * 1.25;
      });
    });
  }

  function initAnimatedAuthModal() {
    const modal = document.getElementById("authModal");
    const card = modal?.querySelector(".auth-modal-card");
    const tabLogin = document.getElementById("tabLogin");
    const tabRegister = document.getElementById("tabRegister");
    const indicator = document.getElementById("authPillIndicator");
    const loginForm = document.getElementById("loginForm");
    const registerForm = document.getElementById("registerForm");
    const heroSub = document.getElementById("authHeroSub");

    const btnShop = document.getElementById("btnAuthModeShop");
    const btnPersonal = document.getElementById("btnAuthModePersonal");
    const shopFields = document.getElementById("regShopFieldsGroup");
    const regShopName = document.getElementById("regShopName");
    const regBizWrap = document.getElementById("regBizTypeWrap");

    const syncAuthMode = (isRegister) => {
      if (indicator) {
        indicator.style.transform = isRegister ? "translateX(100%)" : "translateX(0%)";
      }
      if (heroSub) {
        heroSub.textContent = isRegister
          ? "Cipta akaun kedai atau peribadi dalam 30 saat"
          : "Urus jualan, resit & invois dalam satu tempat";
      }
      const targetForm = isRegister ? registerForm : loginForm;
      nativeAnimate(
        targetForm,
        [
          { opacity: 0.4, transform: `translateX(${isRegister ? "10px" : "-10px"})` },
          { opacity: 1, transform: "translateX(0)" }
        ],
        { duration: 220, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
      );
    };

    tabLogin?.addEventListener("click", () => syncAuthMode(false));
    tabRegister?.addEventListener("click", () => syncAuthMode(true));

    btnShop?.addEventListener("click", () => {
      btnShop.classList.add("active");
      btnPersonal?.classList.remove("active");
      shopFields?.classList.remove("hidden");
      nativeAnimate(
        shopFields,
        [
          { opacity: 0, transform: "translateY(-4px)" },
          { opacity: 1, transform: "translateY(0)" }
        ],
        { duration: 180, easing: "ease-out" }
      );
      regShopName?.focus();
    });

    btnPersonal?.addEventListener("click", () => {
      btnPersonal.classList.add("active");
      btnShop?.classList.remove("active");
      if (regShopName) regShopName.value = "";
      regBizWrap?.classList.add("hidden");
      shopFields?.classList.add("hidden");
    });

    const eyeOpenSvg =
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
    const eyeOffSvg =
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-10-8-10-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 10 8 10 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

    document.querySelectorAll("[data-toggle-pwd]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const inp = document.getElementById(btn.dataset.togglePwd);
        if (!inp) return;
        const show = inp.type === "password";
        inp.type = show ? "text" : "password";
        btn.innerHTML = show ? eyeOffSvg : eyeOpenSvg;
      });
    });

    if (modal && card && typeof MutationObserver !== "undefined") {
      let wasHidden = modal.classList.contains("hidden");
      const obs = new MutationObserver(() => {
        const isHidden = modal.classList.contains("hidden");
        if (wasHidden && !isHidden) {
          nativeAnimate(
            card,
            [
              { opacity: 0, transform: "translateY(12px) scale(0.97)" },
              { opacity: 1, transform: "translateY(0) scale(1)" }
            ],
            { duration: 220, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
          );
        }
        wasHidden = isHidden;
      });
      obs.observe(modal, { attributes: true, attributeFilter: ["class"] });
    }
  }

  function bindViewSwitchAnimations() {
    document.querySelectorAll("[data-goto]").forEach((btn) => {
      btn.addEventListener("click", () => {
        requestAnimationFrame(() => {
          window.scrollTo(0, 0);
          const activeView = document.querySelector(".view.active");
          nativeAnimate(
            activeView,
            [
              { opacity: 0.72, transform: "translateY(4px)" },
              { opacity: 1, transform: "translateY(0)" }
            ],
            { duration: 160, easing: "ease-out" }
          );
        });
      });
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    runSplashScreen();
    initHorizontalHomeScroll();
    initAnimatedAuthModal();
    bindViewSwitchAnimations();
  });
})();

/* ==========================================================================
   KiraKedai — UI Animations, Splash Screen, Parallax & Smooth Scroll
   Lenis + GSAP ScrollTrigger + Motion
   ========================================================================== */
(function () {
  "use strict";

  let lenisInstance = null;

  function runSplashScreen() {
    const splash = document.getElementById("splashScreen");
    const bar = document.getElementById("splashBarFill");
    const logo = splash?.querySelector(".splash-logo-wrap");
    if (!splash) return;

    const finishSplash = () => {
      if (splash.dataset.done === "1") return;
      splash.dataset.done = "1";
      if (window.gsap) {
        window.gsap.to(splash, {
          opacity: 0,
          scale: 1.03,
          duration: 0.42,
          ease: "power2.inOut",
          onComplete: () => {
            splash.style.display = "none";
            initWordReveal();
            initMotionCardsAndHover();
          }
        });
      } else {
        splash.style.transition = "opacity 0.35s ease";
        splash.style.opacity = "0";
        setTimeout(() => { splash.style.display = "none"; }, 360);
      }
    };

    if (window.gsap) {
      if (logo) {
        window.gsap.fromTo(logo, { scale: 0.72, opacity: 0, y: 12 }, { scale: 1, opacity: 1, y: 0, duration: 0.5, ease: "back.out(1.6)" });
      }
      if (bar) {
        window.gsap.to(bar, { width: "100%", duration: 1.35, ease: "power2.out" });
      }
      setTimeout(finishSplash, 1550);
    } else {
      if (bar) {
        bar.style.transition = "width 1.2s ease-out";
        bar.style.width = "100%";
      }
      setTimeout(finishSplash, 1500);
    }
    // Jaminan sentiasa hilang bawah 3 saat
    setTimeout(finishSplash, 2600);
  }

  function initLenis() {
    if (typeof window.Lenis === "undefined") return;
    lenisInstance = new window.Lenis({
      duration: 1.15,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
      touchMultiplier: 1.4
    });

    if (window.gsap && window.ScrollTrigger) {
      window.gsap.registerPlugin(window.ScrollTrigger);
      lenisInstance.on("scroll", window.ScrollTrigger.update);
      window.gsap.ticker.add((time) => {
        lenisInstance.raf(time * 1000);
      });
      window.gsap.ticker.lagSmoothing(0);
    } else {
      const raf = (time) => {
        lenisInstance.raf(time);
        requestAnimationFrame(raf);
      };
      requestAnimationFrame(raf);
    }
  }

  function initParallax() {
    if (!window.gsap || !window.ScrollTrigger) return;
    window.gsap.registerPlugin(window.ScrollTrigger);

    const orb1 = document.querySelector(".parallax-orb-1");
    const orb2 = document.querySelector(".parallax-orb-2");
    if (orb1) {
      window.gsap.to(orb1, {
        y: -110,
        x: 40,
        ease: "none",
        scrollTrigger: { trigger: document.body, start: "top top", end: "bottom bottom", scrub: 0.8 }
      });
    }
    if (orb2) {
      window.gsap.to(orb2, {
        y: 130,
        x: -50,
        ease: "none",
        scrollTrigger: { trigger: document.body, start: "top top", end: "bottom bottom", scrub: 1 }
      });
    }

    document.querySelectorAll(".view.active .card").forEach((card, idx) => {
      if (card.dataset.parallaxBound === "1") return;
      card.dataset.parallaxBound = "1";
      window.gsap.fromTo(
        card,
        { y: 14 },
        {
          y: idx % 2 === 0 ? -8 : -4,
          ease: "none",
          scrollTrigger: {
            trigger: card,
            start: "top bottom",
            end: "bottom top",
            scrub: 0.6
          }
        }
      );
    });
  }

  function initHorizontalHomeScroll() {
    const tracks = document.querySelectorAll("#view-dashboard .kpi-grid, #view-dashboard #channelBreakdown, #view-dashboard #salesPeriodSummary");
    tracks.forEach((track) => {
      if (track.dataset.hScrollBound === "1") return;
      track.dataset.hScrollBound = "1";

      // Wheel mendatar di desktop bila cursor di atas baris kad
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

      // Drag untuk skrol mendatar pada desktop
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

  function splitHeadingWords(el) {
    if (!el || el.dataset.wordsSplit === "1") return;
    if (el.children.length > 0 && !el.classList.contains("brand-wordmark")) return;

    const raw = el.textContent.trim();
    if (!raw) return;
    el.dataset.wordsSplit = "1";
    el.innerHTML = raw
      .split(/\s+/)
      .map((w) => `<span class="word-wrap"><span class="word-inner">${w.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</span></span>`)
      .join(" ");
  }

  function initWordReveal(scopeEl) {
    if (!window.gsap || !window.ScrollTrigger) return;
    window.gsap.registerPlugin(window.ScrollTrigger);
    const root = scopeEl || document;
    const headings = root.querySelectorAll(".view.active .period-label, .view.active .card h2, .view.active .card-header h2, .topbar .brand-wordmark");

    headings.forEach((h) => {
      splitHeadingWords(h);
      const wordNodes = h.querySelectorAll(".word-inner");
      if (!wordNodes.length || h.dataset.wordsAnimated === "1") return;
      h.dataset.wordsAnimated = "1";

      window.gsap.fromTo(
        wordNodes,
        { yPercent: 115, opacity: 0 },
        {
          yPercent: 0,
          opacity: 1,
          duration: 0.65,
          stagger: 0.055,
          ease: "power3.out",
          scrollTrigger: {
            trigger: h,
            start: "top 92%",
            once: true
          }
        }
      );
    });

    setTimeout(() => {
      try {
        window.ScrollTrigger.refresh();
      } catch {}
    }, 60);
  }

  function motionAnimate(target, keyframes, options) {
    if (window.Motion && typeof window.Motion.animate === "function") {
      return window.Motion.animate(target, keyframes, options);
    }
    return null;
  }

  function initMotionCardsAndHover(scopeEl) {
    if (!window.Motion) return;
    const root = scopeEl || document;

    const hero = root.querySelector(".view.active .bento-hero-card");
    if (hero && hero.dataset.motionHero !== "1") {
      hero.dataset.motionHero = "1";
      motionAnimate(hero, { opacity: [0, 1], y: [18, 0], scale: [0.985, 1] }, { duration: 0.5, easing: [0.22, 1, 0.36, 1] });
    }

    const kpis = root.querySelectorAll(".view.active .kpi-card, .view.active .bento-stat-tile, .view.active .bento-action-btn");
    if (kpis.length) {
      motionAnimate(
        kpis,
        { opacity: [0, 1], y: [16, 0], scale: [0.97, 1] },
        { duration: 0.42, delay: window.Motion.stagger ? window.Motion.stagger(0.045) : 0, easing: [0.22, 1, 0.36, 1] }
      );
    }

    const cards = root.querySelectorAll(".view.active .card");
    cards.forEach((card) => {
      if (card.dataset.motionInView === "1") return;
      card.dataset.motionInView = "1";
      if (typeof window.Motion.inView === "function") {
        window.Motion.inView(
          card,
          () => {
            motionAnimate(card, { opacity: [0, 1], y: [22, 0] }, { duration: 0.48, easing: [0.22, 1, 0.36, 1] });
          },
          { margin: "0px 0px -30px 0px" }
        );
      } else {
        motionAnimate(card, { opacity: [0, 1], y: [22, 0] }, { duration: 0.45 });
      }
    });

    const tiles = root.querySelectorAll(".view.active .spotify-tile, .spotify-plan-card");
    if (tiles.length) {
      motionAnimate(
        tiles,
        { opacity: [0, 1], y: [18, 0], scale: [0.96, 1] },
        { duration: 0.45, delay: window.Motion.stagger ? window.Motion.stagger(0.06) : 0, easing: [0.22, 1, 0.36, 1] }
      );
    }

    root.querySelectorAll(".kpi-card, .bento-action-btn, .bento-stat-tile, .spotify-tile, .preset-btn, .nav-btn-center .center-fab-circle").forEach((el) => {
      if (el.dataset.motionHover === "1") return;
      el.dataset.motionHover = "1";
      el.addEventListener("pointerenter", () => {
        motionAnimate(el, { y: -3, scale: 1.02 }, { duration: 0.22, easing: [0.22, 1, 0.36, 1] });
      });
      el.addEventListener("pointerleave", () => {
        motionAnimate(el, { y: 0, scale: 1 }, { duration: 0.25, easing: [0.22, 1, 0.36, 1] });
      });
      el.addEventListener("pointerdown", () => {
        motionAnimate(el, { scale: 0.96 }, { duration: 0.1 });
      });
      el.addEventListener("pointerup", () => {
        motionAnimate(el, { scale: 1 }, { duration: 0.2 });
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
      if (targetForm) {
        motionAnimate(targetForm, { opacity: [0, 1], x: [isRegister ? 16 : -16, 0] }, { duration: 0.32, easing: [0.22, 1, 0.36, 1] });
      }
    };

    tabLogin?.addEventListener("click", () => syncAuthMode(false));
    tabRegister?.addEventListener("click", () => syncAuthMode(true));

    btnShop?.addEventListener("click", () => {
      btnShop.classList.add("active");
      btnPersonal?.classList.remove("active");
      shopFields?.classList.remove("hidden");
      if (shopFields) motionAnimate(shopFields, { opacity: [0, 1], y: [-6, 0] }, { duration: 0.25 });
      regShopName?.focus();
    });

    btnPersonal?.addEventListener("click", () => {
      btnPersonal.classList.add("active");
      btnShop?.classList.remove("active");
      if (regShopName) regShopName.value = "";
      regBizWrap?.classList.add("hidden");
      shopFields?.classList.add("hidden");
    });

    const eyeOpenSvg = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
    const eyeOffSvg = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-10-8-10-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 10 8 10 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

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
          motionAnimate(card, { opacity: [0, 1], scale: [0.92, 1], y: [20, 0] }, { duration: 0.38, easing: [0.22, 1, 0.36, 1] });
        }
        wasHidden = isHidden;
      });
      obs.observe(modal, { attributes: true, attributeFilter: ["class"] });
    }
  }

  function bindViewSwitchAnimations() {
    document.querySelectorAll(".bottom-nav [data-goto], [data-goto]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setTimeout(() => {
          if (lenisInstance) lenisInstance.scrollTo(0, { immediate: true });
          else window.scrollTo(0, 0);
          initWordReveal();
          initMotionCardsAndHover();
          initParallax();
        }, 40);
      });
    });
  }

  function initModalScrollLock() {
    const syncLenisWithModals = () => {
      if (!lenisInstance) return;
      const anyOpen = Boolean(document.querySelector(".modal:not(.hidden)"));
      if (anyOpen) lenisInstance.stop();
      else lenisInstance.start();
    };

    document.querySelectorAll(".modal, .modal-content").forEach((el) => {
      el.setAttribute("data-lenis-prevent", "");
    });

    if (typeof MutationObserver !== "undefined") {
      document.querySelectorAll(".modal").forEach((m) => {
        const obs = new MutationObserver(syncLenisWithModals);
        obs.observe(m, { attributes: true, attributeFilter: ["class"] });
      });
    }
    syncLenisWithModals();
  }

  document.addEventListener("DOMContentLoaded", () => {
    runSplashScreen();
    initLenis();
    initModalScrollLock();
    initAnimatedAuthModal();
    bindViewSwitchAnimations();
    setTimeout(() => {
      initParallax();
      initWordReveal();
      initMotionCardsAndHover();
    }, 120);
  });
})();

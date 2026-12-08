(() => {
  'use strict';
  document.addEventListener('click', (event) => {
    const toggle = event.target.closest('#mobileMenu');
    if (toggle) {
      event.preventDefault();
      event.stopImmediatePropagation();
      const sidebar = document.getElementById('sidebar');
      const backdrop = document.getElementById('sidebarBackdrop');
      if (!sidebar || !backdrop) return;
      const open = !sidebar.classList.contains('open');
      sidebar.classList.toggle('open', open);
      backdrop.classList.toggle('show', open);
      toggle.setAttribute('aria-expanded', String(open));
      backdrop.setAttribute('aria-hidden', String(!open));
      return;
    }
    if (event.target.closest('#closeSidebar, #sidebarBackdrop')) {
      const sidebar = document.getElementById('sidebar');
      const backdrop = document.getElementById('sidebarBackdrop');
      const toggleButton = document.getElementById('mobileMenu');
      sidebar?.classList.remove('open');
      backdrop?.classList.remove('show');
      toggleButton?.setAttribute('aria-expanded', 'false');
      backdrop?.setAttribute('aria-hidden', 'true');
    }
  }, true);
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    document.getElementById('sidebar')?.classList.remove('open');
    document.getElementById('sidebarBackdrop')?.classList.remove('show');
    document.getElementById('mobileMenu')?.setAttribute('aria-expanded', 'false');
    document.getElementById('sidebarBackdrop')?.setAttribute('aria-hidden', 'true');
  });
})();
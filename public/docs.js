'use strict';

/* API reference page: copy buttons + table-of-contents highlighting. */

(function () {
  const t = (text) => (window.t ? window.t(text) : text);

  document.querySelectorAll('.doc-copy').forEach((button) => {
    button.addEventListener('click', async () => {
      const block = button.closest('.doc-code');
      const code = block ? block.querySelector('code') : null;
      if (!code) return;
      const text = code.textContent;
      try {
        await navigator.clipboard.writeText(text);
        button.textContent = t('Copied');
      } catch {
        window.prompt(t('Copy this code'), text);
      }
      setTimeout(() => { button.textContent = t('Copy'); }, 1600);
    });
  });

  const links = Array.from(document.querySelectorAll('.doc-toc a'));
  if (!links.length || !('IntersectionObserver' in window)) return;

  const visible = new Set();

  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) visible.add(entry.target.id);
      else visible.delete(entry.target.id);
    });
    const current = links
      .map((link) => link.getAttribute('href').slice(1))
      .find((id) => visible.has(id));
    links.forEach((link) => {
      link.classList.toggle('active', link.getAttribute('href').slice(1) === current);
    });
  }, { rootMargin: '-15% 0px -70% 0px', threshold: 0 });

  document.querySelectorAll('.doc-sec').forEach((section) => observer.observe(section));

  /* Mobile menu closes after a jump. */
  document.querySelectorAll('.pf-menu a').forEach((link) => {
    link.addEventListener('click', () => {
      const menu = document.querySelector('.pf-menu');
      if (menu) menu.removeAttribute('open');
    });
  });
})();

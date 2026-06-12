document.addEventListener('DOMContentLoaded', () => {
  const cards = document.querySelectorAll('.post-card');
  cards.forEach((card) => {
    card.addEventListener('mousemove', (event) => {
      const rect = card.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      card.style.setProperty('--mouse-x', `${x}px`);
      card.style.setProperty('--mouse-y', `${y}px`);
    });
  });

  // Category dropdown
  const categoryDropdown = document.querySelector('.category-dropdown');
  if (categoryDropdown) {
    const toggleBtn = categoryDropdown.querySelector('.category-toggle');
    const menu = categoryDropdown.querySelector('.dropdown-menu');
    let hideTimeout;

    // Toggle on button click
    toggleBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      menu.classList.toggle('open');
    });

    // Show on hover and cancel any pending hide
    categoryDropdown.addEventListener('mouseenter', () => {
      clearTimeout(hideTimeout);
      menu.classList.add('open');
    });

    // Hide on hover leave with a small delay
    categoryDropdown.addEventListener('mouseleave', () => {
      hideTimeout = setTimeout(() => {
        menu.classList.remove('open');
      }, 100);
    });

    // Close when clicking outside
    document.addEventListener('click', (e) => {
      if (!categoryDropdown.contains(e.target)) {
        clearTimeout(hideTimeout);
        menu.classList.remove('open');
      }
    });
  }


  // Art gallery lightbox
  const artCards = document.querySelectorAll('.art-card');
  if (artCards.length > 0) {
    const lightbox = document.getElementById('lightbox');
    const lbImg = document.getElementById('lightbox-img');
    const lbTitle = document.getElementById('lightbox-title');
    const lbInfo = document.getElementById('lightbox-info');
    const lbClose = document.querySelector('.lightbox-close');

    artCards.forEach((card) => {
      card.addEventListener('click', () => {
        const index = Number(card.getAttribute('data-index'));
        const items = window.__ART_ITEMS || [];
        const item = items[index];
        if (!item) return;
        lbImg.src = item.src;
        lbImg.alt = item.title || '';
        lbTitle.textContent = item.title || '';
        lbInfo.textContent = item.info || '';
        lightbox.classList.add('open');
        lightbox.setAttribute('aria-hidden', 'false');
      });
    });

    function closeLightbox() {
      lightbox.classList.remove('open');
      lightbox.setAttribute('aria-hidden', 'true');
      lbImg.src = '';
      lbTitle.textContent = '';
      lbInfo.textContent = '';
    }

    lbClose?.addEventListener('click', closeLightbox);
    lightbox.addEventListener('click', (e) => {
      if (e.target === lightbox) closeLightbox();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && lightbox.classList.contains('open')) closeLightbox();
    });
  }
});

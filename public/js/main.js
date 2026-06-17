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

  const contentImageFilesInput = document.getElementById('content_image_files');
  const contentImageFilesList = document.getElementById('content-image-files-list');
  const inlineFiles = [];

  function renderContentFileList() {
    if (!contentImageFilesList) return;
    contentImageFilesList.innerHTML = '';
    inlineFiles.forEach((file, index) => {
      const item = document.createElement('div');
      item.className = 'file-list-item';
      item.textContent = `${index + 1}. ${file.name}`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.addEventListener('click', () => {
        inlineFiles.splice(index, 1);
        renderContentFileList();
      });
      item.appendChild(remove);
      contentImageFilesList.appendChild(item);
    });
  }

  if (contentImageFilesInput) {
    contentImageFilesInput.addEventListener('change', (event) => {
      const files = Array.from(event.target.files || []);
      files.forEach((file) => {
        if (inlineFiles.length < 10) {
          inlineFiles.push(file);
        }
      });
      renderContentFileList();
    });
  }

  const adminPostForm = document.querySelector('.admin-form');
  if (adminPostForm) {
    adminPostForm.addEventListener('submit', (event) => {
      const submitter = event.submitter || (document.activeElement && document.activeElement.closest ? document.activeElement.closest('button[type="submit"], input[type="submit"]') : null);
      const action = submitter?.getAttribute('formaction') || submitter?.formAction || adminPostForm.action;
      const method = submitter?.getAttribute('formmethod') || adminPostForm.method || 'POST';
      const formData = new FormData(adminPostForm);
      const isPreviewSubmit = submitter?.name === 'preview' || formData.get('preview') === '1';

      // If preview, open a new tab and render the preview there so the original tab is untouched
      if (isPreviewSubmit) {
        event.preventDefault();
        // include inline files collected via the custom UI
        inlineFiles.forEach((file) => formData.append('content_image_files', file));

        // open a new window synchronously so popup blockers allow it
        const previewWin = window.open('', '_blank');

        fetch(action, {
          method,
          body: formData,
          credentials: 'same-origin'
        })
          .then((response) => response.text())
          .then((html) => {
            if (previewWin && !previewWin.closed) {
              previewWin.document.open();
              previewWin.document.write(html);
              previewWin.document.close();
            } else {
              // fallback: if window couldn't open, replace current page
              document.open();
              document.write(html);
              document.close();
            }
          })
          .catch((error) => {
            console.error('Failed to open preview:', error);
            if (previewWin && !previewWin.closed) previewWin.close();
            alert('Could not open preview. See console for details.');
          });
        return;
      }
    });
  }
});

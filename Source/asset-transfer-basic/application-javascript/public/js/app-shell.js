/* ==========================================================================
   TerraLedger — Application Workspace Shell & Interactive Helpers
   ========================================================================== */

(function (window, document) {
  'use strict';

  document.addEventListener('DOMContentLoaded', function () {
    // 1. Initialize Lucide vector icons
    if (window.lucide) {
      window.lucide.createIcons();
    }

    // 2. Initialize Notyf global toast manager
    if (window.Notyf) {
      window.tlNotify = new window.Notyf({
        duration: 3500,
        position: { x: 'right', y: 'top' },
        ripple: true,
        dismissible: true,
        types: [
          {
            type: 'success',
            background: '#059669'
          },
          {
            type: 'error',
            background: '#dc2626'
          }
        ]
      });
    } else {
      window.tlNotify = {
        success: function () {},
        error: function () {}
      };
    }

    // 3. Highlight active navigation link
    const currentPath = window.location.pathname;
    document.querySelectorAll('.tl-nav-item').forEach(function (link) {
      const href = link.getAttribute('href');
      if (href && href !== '/' && currentPath === href) {
        link.classList.add('active');
      } else if (href === '/display' && (currentPath === '/login_form' || currentPath === '/display')) {
        // Note: POST /login_form renders display or patwari while URL stays /login_form
        const pageMarker = document.querySelector('[data-active-nav]');
        if (pageMarker && pageMarker.dataset.activeNav === href) {
          link.classList.add('active');
        }
      }
    });

    const activeNavOverride = document.querySelector('[data-active-nav]');
    if (activeNavOverride) {
      const targetHref = activeNavOverride.dataset.activeNav;
      document.querySelectorAll('.tl-nav-item').forEach(function (link) {
        link.classList.toggle('active', link.getAttribute('href') === targetHref);
      });
    }

    // 4. Sync Topbar Title & Breadcrumb from View Metadata
    const pageMeta = document.querySelector('[data-page-title]');
    if (pageMeta) {
      const titleEl = document.getElementById('tl-topbar-title');
      const subEl = document.getElementById('tl-topbar-subtitle');
      if (titleEl) titleEl.textContent = pageMeta.dataset.pageTitle;
      if (subEl && pageMeta.dataset.pageSubtitle) {
        subEl.textContent = pageMeta.dataset.pageSubtitle;
      }
    }

    // 5. Mobile Sidebar Drawer Toggle
    const sidebar = document.getElementById('tl-sidebar');
    const backdrop = document.getElementById('tl-backdrop');
    const openBtn = document.getElementById('tl-sidebar-open');
    const closeBtn = document.getElementById('tl-sidebar-close');

    function closeSidebar() {
      if (sidebar) sidebar.classList.remove('open');
      if (backdrop) backdrop.classList.remove('open');
    }

    if (openBtn && sidebar && backdrop) {
      openBtn.addEventListener('click', function () {
        sidebar.classList.add('open');
        backdrop.classList.add('open');
      });
    }
    if (closeBtn) closeBtn.addEventListener('click', closeSidebar);
    if (backdrop) backdrop.addEventListener('click', closeSidebar);

    // 6. Initialize DataTables on enterprise tables
    if (window.jQuery && window.jQuery.fn && window.jQuery.fn.DataTable) {
      window.jQuery('.tl-datatable').each(function () {
        const $table = window.jQuery(this);
        if (!window.jQuery.fn.DataTable.isDataTable(this)) {
          $table.DataTable({
            pageLength: 10,
            lengthMenu: [5, 10, 25, 50],
            order: [],
            language: {
              search: '',
              searchPlaceholder: 'Filter records by ID, owner, location...',
              emptyTable: 'No ledger records available to display.',
              lengthMenu: 'Show _MENU_ entries'
            }
          });
        }
      });
    }

    // 7. Copy to Clipboard helper
    document.addEventListener('click', function (e) {
      const copyBtn = e.target.closest('[data-copy]');
      if (!copyBtn) return;
      const text = copyBtn.dataset.copy;
      if (!text) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          if (window.tlNotify) window.tlNotify.success('Copied "' + text + '" to clipboard');
        });
      }
    });
  });
})(window, document);

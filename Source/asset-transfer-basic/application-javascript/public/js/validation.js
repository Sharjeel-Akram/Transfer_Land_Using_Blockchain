/* ==========================================================================
   TerraLedger — Enterprise Frontend Form Validation Engine
   ========================================================================== */

(function (window) {
  'use strict';

  const RULES = {
    required: function (value, el) {
      if (el.type === 'checkbox') {
        return el.checked ? '' : (el.dataset.msgRequired || 'You must confirm this requirement to proceed.');
      }
      return value.trim().length > 0 ? '' : (el.dataset.msgRequired || 'This field is required.');
    },
    cnic: function (value) {
      const clean = value.trim();
      if (!/^\d{13}$/.test(clean)) {
        return 'Enter a valid 13-digit CNIC without dashes (e.g. 3520212345671).';
      }
      return '';
    },
    mobile: function (value) {
      const clean = value.trim();
      if (!/^03\d{9}$/.test(clean)) {
        return 'Enter a valid 11-digit Pakistani mobile number starting with 03 (e.g. 03001234567).';
      }
      return '';
    },
    phone: function (value) {
      const clean = value.replace(/[\s()-]/g, '').trim();
      if (!/^\+?\d{7,15}$/.test(clean)) {
        return 'Enter a valid phone number (7 to 15 digits).';
      }
      return '';
    },
    email: function (value) {
      const clean = value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) {
        return 'Enter a valid email address (e.g. name@organization.com).';
      }
      return '';
    },
    username: function (value) {
      const clean = value.trim();
      if (clean.length < 3 || clean.length > 50) {
        return 'Identity name must be between 3 and 50 characters.';
      }
      if (!/^[a-zA-Z][a-zA-Z0-9_.-]*$/.test(clean)) {
        return 'Start with a letter and use only letters, numbers, dots, underscores, or hyphens (no spaces).';
      }
      return '';
    },
    fullName: function (value) {
      const clean = value.trim();
      if (clean.length < 2 || clean.length > 60) {
        return 'Name must be between 2 and 60 characters.';
      }
      if (!/^[a-zA-Z][a-zA-Z\s.-]*$/.test(clean)) {
        return 'Enter a valid name using letters, spaces, dots, or hyphens.';
      }
      return '';
    },
    password: function (value) {
      if (value.length < 8) {
        return 'Password must be at least 8 characters long.';
      }
      if (!/[a-zA-Z]/.test(value) || !/\d/.test(value)) {
        return 'Password must include at least 1 letter and 1 number.';
      }
      if (/\s/.test(value)) {
        return 'Password cannot contain spaces.';
      }
      return '';
    },
    landId: function (value) {
      const clean = value.trim();
      if (!/^[a-zA-Z0-9_-]{2,64}$/.test(clean)) {
        return 'Land ID must be 2–64 characters (letters, numbers, hyphens, or underscores; no spaces).';
      }
      return '';
    },
    alphaText: function (value) {
      const clean = value.trim();
      if (clean.length < 2 || clean.length > 60) {
        return 'Must be between 2 and 60 characters.';
      }
      if (!/^[a-zA-Z][a-zA-Z\s.-]*$/.test(clean)) {
        return 'Use alphabetic characters, spaces, dots, or hyphens only.';
      }
      return '';
    },
    alnumText: function (value) {
      const clean = value.trim();
      if (clean.length < 1 || clean.length > 60) {
        return 'Must be between 1 and 60 characters.';
      }
      if (!/^[a-zA-Z0-9][a-zA-Z0-9\s/.-]*$/.test(clean)) {
        return 'Use valid alphanumeric characters, hyphens, or slashes only.';
      }
      return '';
    },
    address: function (value) {
      const clean = value.trim();
      if (clean.length < 4 || clean.length > 200) {
        return 'Address must be between 4 and 200 characters.';
      }
      return '';
    },
    positiveNumber: function (value, el) {
      const clean = value.trim();
      if (clean === '' || isNaN(clean)) {
        return 'Enter a valid numeric value.';
      }
      const num = Number(clean);
      const min = el.dataset.min ? Number(el.dataset.min) : 1;
      const max = el.dataset.max ? Number(el.dataset.max) : 100000000000;
      if (!Number.isFinite(num) || num < min) {
        return 'Value must be at least ' + min.toLocaleString() + '.';
      }
      if (num > max) {
        return 'Value cannot exceed ' + max.toLocaleString() + '.';
      }
      return '';
    }
  };

  function getErrorElement(el) {
    if (el.id) {
      const byId = document.getElementById(el.id + '-error');
      if (byId) return byId;
    }
    const group = el.closest('.tl-field-group, .mb-3, .mb-4, .form-group');
    if (group) {
      return group.querySelector('.tl-field-error');
    }
    return null;
  }

  function validateField(el, form) {
    const ruleAttr = el.dataset.validate;
    if (!ruleAttr) return true;

    const rules = ruleAttr.split('|').map((r) => r.trim()).filter(Boolean);
    const val = el.value || '';
    let errorMsg = '';

    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      if (rule.startsWith('match:')) {
        const targetName = rule.split(':')[1];
        const targetEl = form.querySelector('[name="' + targetName + '"]');
        if (targetEl && val !== targetEl.value) {
          errorMsg = el.dataset.msgMatch || 'Values do not match.';
        }
      } else if (rule.startsWith('matchText:')) {
        const expected = rule.split(':')[1];
        const sourceEl = form.querySelector('[name="' + expected + '"]');
        if (sourceEl && val.trim() !== sourceEl.value.trim()) {
          errorMsg = 'Confirmation text must exactly match the Land ID.';
        }
      } else if (rule.startsWith('minlen:')) {
        const minLen = parseInt(rule.split(':')[1], 10);
        if (val.trim().length < minLen) {
          errorMsg = 'Must be at least ' + minLen + ' characters.';
        }
      } else if (rule.startsWith('maxlen:')) {
        const maxLen = parseInt(rule.split(':')[1], 10);
        if (val.trim().length > maxLen) {
          errorMsg = 'Cannot exceed ' + maxLen + ' characters.';
        }
      } else if (RULES[rule]) {
        if (rule === 'required' || val.trim().length > 0 || el.type === 'checkbox') {
          errorMsg = RULES[rule](val, el);
        }
      }

      if (errorMsg) break;
    }

    const errEl = getErrorElement(el);
    if (errorMsg) {
      el.classList.remove('is-valid');
      el.classList.add('is-invalid');
      el.setAttribute('aria-invalid', 'true');
      if (errEl) {
        errEl.textContent = errorMsg;
        errEl.classList.add('visible');
      }
      return false;
    } else {
      el.classList.remove('is-invalid');
      if (val.trim().length > 0 || (el.type === 'checkbox' && el.checked)) {
        el.classList.add('is-valid');
      } else {
        el.classList.remove('is-valid');
      }
      el.setAttribute('aria-invalid', 'false');
      if (errEl) {
        errEl.textContent = '';
        errEl.classList.remove('visible');
      }
      return true;
    }
  }

  function updatePasswordStrength(el) {
    const targetSelector = el.dataset.strengthTarget;
    if (!targetSelector) return;
    const bar = document.querySelector(targetSelector);
    const label = document.querySelector(targetSelector + '-label');
    if (!bar) return;

    const v = el.value || '';
    let score = 0;
    if (v.length >= 8) score++;
    if (/[a-z]/.test(v) && /[A-Z]/.test(v)) score++;
    if (/\d/.test(v)) score++;
    if (/[^a-zA-Z0-9]/.test(v)) score++;
    if (v.length >= 12) score++;

    const widths = ['0%', '25%', '45%', '70%', '88%', '100%'];
    const colors = ['#cbd5e1', '#dc2626', '#f59e0b', '#3b82f6', '#10b981', '#059669'];
    const labels = ['Enter password', 'Weak', 'Fair', 'Good', 'Strong', 'Enterprise Strong'];

    bar.style.width = v.length === 0 ? '0%' : widths[score];
    bar.style.backgroundColor = colors[score];
    if (label) {
      label.textContent = v.length === 0 ? 'Min 8 chars, 1 letter & 1 number' : labels[score];
      label.style.color = v.length === 0 ? '#64748b' : colors[score];
    }
  }

  function formatCnicPreview(cnicDigits) {
    const clean = (cnicDigits || '').replace(/\D/g, '').slice(0, 13);
    if (clean.length <= 5) return clean;
    if (clean.length <= 12) return clean.slice(0, 5) + '-' + clean.slice(5);
    return clean.slice(0, 5) + '-' + clean.slice(5, 12) + '-' + clean.slice(12);
  }

  function attachInputEnhancements(form) {
    form.querySelectorAll('[data-normalize]').forEach(function (el) {
      el.addEventListener('input', function () {
        const mode = el.dataset.normalize;
        if (mode === 'digits' || mode === 'cnic') {
          const maxLen = el.getAttribute('maxlength') ? parseInt(el.getAttribute('maxlength'), 10) : 20;
          const cleaned = el.value.replace(/\D/g, '').slice(0, maxLen);
          if (el.value !== cleaned) {
            el.value = cleaned;
          }
          if (mode === 'cnic' && el.dataset.previewTarget) {
            const previewEl = document.querySelector(el.dataset.previewTarget);
            if (previewEl) {
              previewEl.textContent = cleaned.length > 0 ? formatCnicPreview(cleaned) : 'XXXXX-XXXXXXX-X';
            }
          }
        } else if (mode === 'trim') {
          el.value = el.value.replace(/\s+/g, '');
        }
      });
    });

    form.querySelectorAll('[data-strength-target]').forEach(function (el) {
      el.addEventListener('input', function () {
        updatePasswordStrength(el);
        const confirmEl = form.querySelector('[data-validate*="match:' + el.name + '"]');
        if (confirmEl && confirmEl.value.length > 0) {
          validateField(confirmEl, form);
        }
      });
    });

    form.querySelectorAll('.tl-pw-toggle').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const targetId = btn.dataset.target;
        const input = document.getElementById(targetId);
        if (!input) return;
        const isPassword = input.type === 'password';
        input.type = isPassword ? 'text' : 'password';
        btn.setAttribute('aria-label', isPassword ? 'Hide password' : 'Show password');
        btn.innerHTML = isPassword
          ? '<i data-lucide="eye-off" style="width:17px;height:17px;"></i>'
          : '<i data-lucide="eye" style="width:17px;height:17px;"></i>';
        if (window.lucide) {
          window.lucide.createIcons();
        }
      });
    });
  }

  function initEnterpriseForms() {
    document.querySelectorAll('form[data-enterprise-form]').forEach(function (form) {
      attachInputEnhancements(form);

      const fields = Array.from(form.querySelectorAll('[data-validate]'));
      fields.forEach(function (field) {
        const evt = (field.type === 'checkbox' || field.tagName === 'SELECT') ? 'change' : 'input';
        field.addEventListener(evt, function () {
          if (field.dataset.touched === 'true' || form.dataset.submitted === 'true') {
            validateField(field, form);
          }
        });
        field.addEventListener('blur', function () {
          field.dataset.touched = 'true';
          validateField(field, form);
        });
      });

      form.addEventListener('submit', function (event) {
        form.dataset.submitted = 'true';
        let firstInvalid = null;
        let errorCount = 0;

        fields.forEach(function (field) {
          field.dataset.touched = 'true';
          const ok = validateField(field, form);
          if (!ok) {
            errorCount++;
            if (!firstInvalid) firstInvalid = field;
          }
        });

        const summaryBox = form.querySelector('.tl-validation-summary');

        if (errorCount > 0) {
          event.preventDefault();
          event.stopPropagation();

          if (summaryBox) {
            summaryBox.innerHTML =
              '<div class="alert alert-danger d-flex align-items-center gap-2 py-2 px-3 mb-3 rounded-3">' +
              '<i data-lucide="alert-circle" style="width:18px;height:18px;flex-shrink:0;"></i>' +
              '<span>Please fix <strong>' + errorCount + '</strong> highlighted field' + (errorCount > 1 ? 's' : '') + ' before continuing.</span>' +
              '</div>';
            if (window.lucide) window.lucide.createIcons();
          }
          if (window.tlNotify) {
            window.tlNotify.error('Please fix the highlighted validation errors.');
          }
          if (firstInvalid) {
            firstInvalid.focus();
          }
          return;
        }

        if (summaryBox) {
          summaryBox.innerHTML = '';
        }

        // Demo-only client submit (e.g. landing page contact form)
        if (form.dataset.clientOnly === 'true') {
          event.preventDefault();
          if (window.Swal) {
            Swal.fire({
              icon: 'success',
              title: form.dataset.successTitle || 'Inquiry Received',
              text: form.dataset.successText || 'Thank you for contacting TerraLedger. Our registry support team will respond shortly.',
              confirmButtonColor: '#059669'
            });
          }
          form.reset();
          fields.forEach(function (f) {
            f.classList.remove('is-valid', 'is-invalid');
            f.dataset.touched = 'false';
          });
          form.dataset.submitted = 'false';
          return;
        }

        // Confirmation dialog for critical blockchain transactions
        if (form.dataset.confirmTitle && form.dataset.confirmed !== 'true' && window.Swal) {
          event.preventDefault();
          Swal.fire({
            title: form.dataset.confirmTitle,
            text: form.dataset.confirmText || 'This action will be submitted to the Hyperledger Fabric ledger.',
            icon: form.dataset.confirmIcon || 'warning',
            showCancelButton: true,
            confirmButtonColor: form.dataset.confirmColor || '#059669',
            cancelButtonColor: '#64748b',
            confirmButtonText: form.dataset.confirmButton || 'Confirm & Submit'
          }).then(function (result) {
            if (result.isConfirmed) {
              form.dataset.confirmed = 'true';
              setLoadingState(form);
              form.submit();
            }
          });
          return;
        }

        setLoadingState(form);
      });
    });
  }

  function setLoadingState(form) {
    const submitBtn = form.querySelector('button[type="submit"], input[type="submit"]');
    if (submitBtn && submitBtn.tagName === 'BUTTON') {
      const loadingText = submitBtn.dataset.loadingText || 'Processing on Ledger...';
      submitBtn.disabled = true;
      submitBtn.innerHTML =
        '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>' +
        loadingText;
    }
  }

  document.addEventListener('DOMContentLoaded', initEnterpriseForms);

  window.TerraValidation = {
    validateField: validateField,
    formatCnicPreview: formatCnicPreview
  };
})(window);

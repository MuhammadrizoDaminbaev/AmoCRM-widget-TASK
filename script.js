/**
 * Dubli Widget — Дубли контактов и сделок
 * AmoCRM Widget v1.0.0
 */

define(['jquery'], function ($) {

  var DubliWidget = function () {
    var self = this;

    // ── API ──────────────────────────────────────────────
    function api(url, method, data) {
      return $.ajax({
        url: '/api/v4' + url,
        method: method || 'GET',
        contentType: 'application/json',
        data: data ? JSON.stringify(data) : undefined
      });
    }

    function fetchAll(endpoint, embed) {
      var all = [], page = 1;
      function next() {
        return api(endpoint + '?page=' + page + '&limit=250&with=' + embed)
          .then(function (r) {
            var key = embed === 'custom_fields_values' ? 'contacts' : embed;
            var items = ((r || {})._embedded || {})[key] || [];
            all = all.concat(items);
            if (items.length === 250) { page++; return next(); }
            return all;
          })
          .catch(function () { return all; });
      }
      return next();
    }

    // ── Helpers ──────────────────────────────────────────
    function norm(s) {
      return (s || '').toString().toLowerCase().replace(/[\s\-\(\)\+]/g, '').replace(/^7/, '8');
    }

    function getField(c, code) {
      var out = [];
      (c.custom_fields_values || []).forEach(function (f) {
        if (f.field_code === code) (f.values || []).forEach(function (v) { if (v.value) out.push(norm(v.value)); });
      });
      return out;
    }

    function findGroups(items) {
      var map = {}, groups = [];
      items.forEach(function (item) {
        var hit = null;
        item.keys.forEach(function (k) { if (map[k] !== undefined) hit = map[k]; });
        if (hit === null) { hit = groups.length; groups.push([item]); }
        else groups[hit].push(item);
        item.keys.forEach(function (k) { map[k] = hit; });
      });
      return groups.filter(function (g) { return g.length > 1; });
    }

    // ── Contacts ─────────────────────────────────────────
    function scanContacts() {
      return fetchAll('/contacts', 'custom_fields_values').then(function (list) {
        return findGroups(list.map(function (c) {
          var phones = getField(c, 'PHONE');
          var emails = getField(c, 'EMAIL');
          var keys = phones.filter(function (p) { return p.length > 5; }).map(function (p) { return 'p:' + p; })
            .concat(emails.filter(function (e) { return e.length > 3; }).map(function (e) { return 'e:' + e; }));
          if (!keys.length && c.name) keys.push('n:' + norm(c.name));
          return { id: c.id, name: c.name, phones: phones, emails: emails, keys: keys };
        }));
      });
    }

    function mergeContacts(mainId, dupIds) {
      return Promise.all(dupIds.map(function (dupId) {
        return api('/contacts/' + dupId + '?with=leads').then(function (r) {
          var leads = ((r._embedded || {}).leads) || [];
          return Promise.all(leads.map(function (l) {
            return api('/leads/' + l.id).then(function (lead) {
              var contacts = ((lead._embedded || {}).contacts || [])
                .filter(function (c) { return c.id !== dupId; })
                .map(function (c) { return { id: c.id }; });
              if (!contacts.some(function (c) { return c.id === mainId; })) contacts.push({ id: mainId });
              return api('/leads', 'PATCH', [{ id: l.id, _embedded: { contacts: contacts } }]);
            });
          })).then(function () { return api('/contacts', 'DELETE', [{ id: dupId }]); });
        });
      }));
    }

    // ── Leads ────────────────────────────────────────────
    function scanLeads() {
      return fetchAll('/leads', 'contacts').then(function (list) {
        return findGroups(
          list.filter(function (l) { return l.status_id !== 142 && l.status_id !== 143; })
            .map(function (l) {
              var cid = (((l._embedded || {}).contacts) || [])[0];
              var keys = cid ? ['cl:' + cid.id + ':' + l.pipeline_id] : [];
              if (l.name) keys.push('n:' + norm(l.name));
              return { id: l.id, name: l.name, price: l.price, contact: cid || null, keys: keys };
            })
        );
      });
    }

    function mergeLeads(mainId, dupIds) {
      return api('/leads', 'DELETE', dupIds.map(function (id) { return { id: id }; }));
    }

    // ── Toast ────────────────────────────────────────────
    function toast(msg, type) {
      var $t = $('<div class="dubli-toast ' + (type || 'success') + '">' + msg + '</div>');
      $('body').append($t);
      setTimeout(function () { $t.fadeOut(300, function () { $t.remove(); }); }, 3000);
    }

    // ── Groups HTML ──────────────────────────────────────
    function groupsHTML(groups, type) {
      if (!groups.length) return '<div class="dubli-state"><div class="dubli-state-icon">✅</div><p>Дубликаты не найдены</p></div>';

      var sub = ((AMOCRM.constant('account')) || {}).subdomain || '';
      var entity = type === 'contacts' ? 'contacts' : 'leads';

      return groups.map(function (group, gi) {
        var rows = group.map(function (item, ii) {
          var url = sub ? 'https://' + sub + '.amocrm.ru/' + entity + '/detail/' + item.id : '#';
          var meta = type === 'contacts'
            ? [item.phones[0] && '📞 ' + item.phones[0], item.emails[0] && '✉️ ' + item.emails[0]].filter(Boolean).join(' | ')
            : [item.price && '💰 ' + item.price.toLocaleString('ru'), item.contact && '👤 ' + item.contact.name].filter(Boolean).join(' | ');

          return '<div class="dubli-record">' +
            '<input type="radio" class="dubli-record-radio" name="m_' + type + '_' + gi + '" value="' + item.id + '" ' + (!ii ? 'checked' : '') + '>' +
            '<div class="dubli-record-info">' +
              '<div class="dubli-record-name"><a href="' + url + '" target="_blank">' + (item.name || '—') + '</a></div>' +
              '<div class="dubli-record-meta">' + (meta || '—') + '</div>' +
            '</div>' +
            '<span class="dubli-record-tag ' + (!ii ? 'main' : 'dup') + '">' + (!ii ? 'Основная' : 'Дубликат') + '</span>' +
          '</div>';
        }).join('');

        return '<div class="dubli-group" data-gi="' + gi + '" data-type="' + type + '">' +
          '<div class="dubli-group-header">' +
            '<div class="dubli-group-title">Группа ' + (gi + 1) + '<span class="dubli-group-badge">' + group.length + '</span></div>' +
            '<div class="dubli-group-actions">' +
              '<button class="dubli-widget-btn dubli-merge-group" data-gi="' + gi + '" data-type="' + type + '" style="padding:5px 12px;font-size:12px">Объединить</button>' +
              '<span class="dubli-group-toggle">▼</span>' +
            '</div>' +
          '</div>' +
          '<div class="dubli-records">' + rows + '</div>' +
        '</div>';
      }).join('');
    }

    // ── Modal ────────────────────────────────────────────
    function openModal() {
      var data = { contacts: null, leads: null };

      $('body').append(
        '<div class="dubli-modal-overlay" id="dubli-overlay">' +
          '<div class="dubli-modal">' +
            '<div class="dubli-modal-header">' +
              '<h2>🔍 Дубли контактов и сделок</h2>' +
              '<button class="dubli-modal-close" id="dubli-close">✕</button>' +
            '</div>' +
            '<div class="dubli-tabs">' +
              '<div class="dubli-tab active" data-tab="contacts">Контакты <span class="dubli-tab-count" id="cnt-c">—</span></div>' +
              '<div class="dubli-tab" data-tab="leads">Сделки <span class="dubli-tab-count" id="cnt-l">—</span></div>' +
            '</div>' +
            '<div class="dubli-tab-panel active" id="panel-contacts">' +
              '<div class="dubli-action-bar">' +
                '<div class="dubli-stats" id="stats-c"></div>' +
                '<div style="display:flex;gap:8px">' +
                  '<button class="dubli-widget-btn" id="btn-scan-c">🔍 Сканировать контакты</button>' +
                  '<button class="dubli-widget-btn danger" id="btn-all-c" style="display:none">⚡ Объединить все</button>' +
                '</div>' +
              '</div>' +
              '<div class="dubli-content" id="content-c"><div class="dubli-state"><div class="dubli-state-icon">👥</div><p>Нажмите «Сканировать»</p></div></div>' +
            '</div>' +
            '<div class="dubli-tab-panel" id="panel-leads">' +
              '<div class="dubli-action-bar">' +
                '<div class="dubli-stats" id="stats-l"></div>' +
                '<div style="display:flex;gap:8px">' +
                  '<button class="dubli-widget-btn" id="btn-scan-l">🔍 Сканировать сделки</button>' +
                  '<button class="dubli-widget-btn danger" id="btn-all-l" style="display:none">⚡ Объединить все</button>' +
                '</div>' +
              '</div>' +
              '<div class="dubli-content" id="content-l"><div class="dubli-state"><div class="dubli-state-icon">📋</div><p>Нажмите «Сканировать»</p></div></div>' +
            '</div>' +
          '</div>' +
        '</div>'
      );

      var $ov = $('#dubli-overlay');

      // Tabs
      $ov.on('click', '.dubli-tab', function () {
        $ov.find('.dubli-tab, .dubli-tab-panel').removeClass('active');
        $(this).addClass('active');
        $('#panel-' + $(this).data('tab')).addClass('active');
      });

      // Collapse groups
      $ov.on('click', '.dubli-group-header', function (e) {
        if (!$(e.target).closest('.dubli-merge-group').length)
          $(this).closest('.dubli-group').toggleClass('collapsed');
      });

      // Radio → update tags
      $ov.on('change', '.dubli-record-radio', function () {
        var selId = +$(this).val();
        $(this).closest('.dubli-group').find('.dubli-record').each(function () {
          var isMain = +$(this).find('.dubli-record-radio').val() === selId;
          $(this).find('.dubli-record-tag').removeClass('main dup').addClass(isMain ? 'main' : 'dup').text(isMain ? 'Основная' : 'Дубликат');
        });
      });

      // Scan
      function doScan(type) {
        var isC = type === 'contacts';
        var ids = { btn: isC ? '#btn-scan-c' : '#btn-scan-l', cnt: isC ? '#cnt-c' : '#cnt-l', stats: isC ? '#stats-c' : '#stats-l', content: isC ? '#content-c' : '#content-l', btnAll: isC ? '#btn-all-c' : '#btn-all-l' };
        var label = isC ? 'контакты' : 'сделки';

        $(ids.btn).prop('disabled', true).text('⏳ Сканирование...');
        $(ids.content).html('<div class="dubli-state"><div class="dubli-spinner"></div><p>Сканирование...</p></div>');

        (isC ? scanContacts() : scanLeads()).then(function (groups) {
          data[type] = groups;
          var total = groups.reduce(function (s, g) { return s + g.length; }, 0);
          $(ids.cnt).text(groups.length);
          $(ids.stats).html(groups.length ? '<strong>' + total + '</strong> дублей в <strong>' + groups.length + '</strong> группах' : '');
          groups.length ? $(ids.btnAll).show() : $(ids.btnAll).hide();
          $(ids.content).html(groupsHTML(groups, type));
          $(ids.btn).prop('disabled', false).text('🔄 Сканировать ' + label);
        }).catch(function () {
          $(ids.content).html('<div class="dubli-state"><div class="dubli-state-icon">❌</div><p>Ошибка загрузки</p></div>');
          $(ids.btn).prop('disabled', false).text('🔍 Сканировать ' + label);
        });
      }

      $('#btn-scan-c').on('click', function () { doScan('contacts'); });
      $('#btn-scan-l').on('click', function () { doScan('leads'); });

      // Merge single group
      $ov.on('click', '.dubli-merge-group', function (e) {
        e.stopPropagation();
        var type = $(this).data('type');
        var gi = +$(this).data('gi');
        var $group = $(this).closest('.dubli-group');
        var mainId = +$group.find('input[type=radio]:checked').val();
        var groups = data[type];
        if (!groups || !groups[gi]) return;

        var dupIds = groups[gi].filter(function (i) { return i.id !== mainId; }).map(function (i) { return i.id; });
        if (!dupIds.length) return;

        var $btn = $(this).prop('disabled', true).text('⏳');
        (type === 'contacts' ? mergeContacts : mergeLeads)(mainId, dupIds)
          .then(function () {
            $group.fadeOut(300, function () { $group.remove(); });
            groups.splice(gi, 1);
            (type === 'contacts' ? $('#cnt-c') : $('#cnt-l')).text(groups.length);
            if (!groups.length) (type === 'contacts' ? $('#btn-all-c') : $('#btn-all-l')).hide();
            toast('Объединено!', 'success');
          })
          .catch(function () { toast('Ошибка объединения', 'error'); $btn.prop('disabled', false).text('Объединить'); });
      });

      // Merge all
      $('#btn-all-c, #btn-all-l').on('click', function () {
        var type = this.id.includes('-c') ? 'contacts' : 'leads';
        var groups = data[type];
        if (!groups || !groups.length || !confirm('Объединить все группы?')) return;

        var $btn = $(this).prop('disabled', true).text('⏳');
        var fn = type === 'contacts' ? mergeContacts : mergeLeads;
        var chain = Promise.resolve();
        groups.forEach(function (g) {
          var mainId = g[0].id;
          var dups = g.slice(1).map(function (i) { return i.id; });
          chain = chain.then(function () { return fn(mainId, dups); });
        });
        chain.then(function () {
          data[type] = [];
          (type === 'contacts' ? $('#content-c') : $('#content-l')).html(groupsHTML([], type));
          (type === 'contacts' ? $('#cnt-c') : $('#cnt-l')).text(0);
          $btn.hide();
          toast('Все объединены!', 'success');
        }).catch(function () { toast('Ошибка', 'error'); $btn.prop('disabled', false).text('⚡ Объединить все'); });
      });

      // Close
      $('#dubli-close').on('click', closeModal);
      $ov.on('click', function (e) { if ($(e.target).is($ov)) closeModal(); });
      $(document).on('keydown.dubli', function (e) { if (e.key === 'Escape') closeModal(); });
    }

    function closeModal() {
      $('#dubli-overlay').fadeOut(200, function () { $(this).remove(); });
      $(document).off('keydown.dubli');
    }

    // ── Callbacks ────────────────────────────────────────
    this.callbacks = {
      render:          function () { self.add_css('css/style.css'); return true; },
      init:            function () {
        var $btn = $('<button class="dubli-widget-btn" style="margin:10px 14px;width:calc(100% - 28px)">🔍 Дубли контактов и сделок</button>');
        $btn.on('click', openModal);
        $('.widget-list__widget_inner, .widget_inner').first().prepend($btn);
        return true;
      },
      bind_actions:    function () { return true; },
      settings:        function () { return true; },
      dpSettings:      function () {},
      advancedSettings:function () {},
      destroy:         function () { closeModal(); },
      contacts:        { selected: function () {} },
      leads:           { selected: function () {} },
      onSave:          function () { return true; }
    };

    return this;
  };

  return DubliWidget;
});

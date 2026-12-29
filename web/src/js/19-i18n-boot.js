  // --- UI language (FR / EN native) ---
  const I18N = {
    fr: { fileTree: 'Fichiers', fileOutline: 'Plan', newFile: 'Nouveau fichier', newFolder: 'Nouveau dossier', upload: 'Importer', uploadFiles: 'Importer des fichiers…', uploadFolder: 'Importer un dossier…', delete: 'Supprimer', logout: 'Déconnexion', modeEditing: 'Édition', modeEditingDesc: 'Modifier le contenu directement', modeReviewing: 'Révision', modeReviewingDesc: 'Commenter chaque ligne et proposer un remplacement', reviewPanel: 'Révision', trackChanges: 'Suivi des modifications', trackForYou: 'Pour moi', trackForAll: 'Pour tous', dashAll: 'Tous les projets', dashMine: 'Vos projets', dashShared: 'Partagés avec vous', dashArchive: 'Archives', dashTags: 'Étiquettes', dashInvites: 'Invitations', dashTrash: 'Corbeille', dashModeration: 'Modération', visualMode: 'Visuel', zoomPanel: 'Zoom panneau', wsPersonal: 'Espace de travail personnel', wsShared: 'Espace de travail partagé', noSearchMatch: 'Aucun fichier correspondant', historyTitle: 'Historique des versions', refresh: '↻ Actualiser', close: 'Fermer', restoreVer: '↺ Restaurer cette version', dropUpload: 'Déposez vos fichiers ou dossiers pour importer', noOutline: 'Aucune section' },
    en: { fileTree: 'Files', fileOutline: 'Outline', newFile: 'New file', newFolder: 'New folder', upload: 'Upload', uploadFiles: 'Upload files…', uploadFolder: 'Upload folder…', delete: 'Delete', logout: 'Log out', modeEditing: 'Editing', modeEditingDesc: 'Edit content directly', modeReviewing: 'Reviewing', modeReviewingDesc: 'Comment on any line and suggest a replacement', reviewPanel: 'Review', trackChanges: 'Track Changes', trackForYou: 'For you', trackForAll: 'For everyone', dashAll: 'All projects', dashMine: 'Your projects', dashShared: 'Shared with you', dashArchive: 'Archive', dashTags: 'Project tags', dashInvites: 'Invitations', dashTrash: 'Trash', dashModeration: 'Moderation', visualMode: 'Visual', zoomPanel: 'Panel zoom', wsPersonal: 'Personal workspace', wsShared: 'Shared workspace', noSearchMatch: 'No matching files', historyTitle: 'Version history', refresh: '↻ Refresh', close: 'Close', restoreVer: '↺ Restore this version', dropUpload: 'Drop files or folders to upload', noOutline: 'No sections' },
  };
  let uiLang = 'fr';
  try { uiLang = localStorage.getItem('latexnc_ui_lang') || 'fr'; } catch (_) {}
  window.uiT = (key) => (I18N[uiLang === 'en' ? 'en' : 'fr'][key]) || key;
  function applyUiLang() {
    const d = I18N[uiLang === 'en' ? 'en' : 'fr'];
    document.documentElement.lang = uiLang === 'en' ? 'en' : 'fr';
    document.querySelectorAll('[data-i18n]').forEach((n) => { if (d[n.dataset.i18n]) n.textContent = d[n.dataset.i18n]; });
    if (typeof updateSidebarWorkspaceLabel === 'function') updateSidebarWorkspaceLabel();
    if (typeof renderWebOutline === 'function') renderWebOutline();
    if (typeof renderProjectsList === 'function' && state.repos && state.repos.length) renderProjectsList();
    else if (typeof renderDashTags === 'function') renderDashTags();
    if (window.lncSetEn) window.lncSetEn(uiLang === 'en');
    if (typeof window.lncRefreshAiLang === 'function') window.lncRefreshAiLang();
  }
  if (uiLang !== 'en') uiLang = 'fr';
  const langSel = $('lang-select');
  langSel.value = uiLang;
  langSel.onchange = () => {
    uiLang = langSel.value === 'en' ? 'en' : 'fr';
    try { localStorage.setItem('latexnc_ui_lang', uiLang); } catch (_) {}
    applyUiLang();
    if (typeof applyWebTheme === 'function') applyWebTheme(document.documentElement.dataset.theme);
    if (typeof window.refreshSuggestUi === 'function') window.refreshSuggestUi();
    if (typeof window.lncRefreshVisualIfOpen === 'function') window.lncRefreshVisualIfOpen(true);
    if (typeof window.lncRefreshAiLang === 'function') window.lncRefreshAiLang();
    if (typeof activateDashFilter === 'function' && $('panel-projects') && $('panel-projects').classList.contains('active')) {
      activateDashFilter(typeof projFilterMode === 'string' ? projFilterMode : 'all');
    }
  };
  applyUiLang();
  if (typeof applyWebTheme === 'function') applyWebTheme(document.documentElement.dataset.theme);
  if (typeof window.refreshSuggestUi === 'function') window.refreshSuggestUi();

  // Boot (Same-origin Workers Static Assets + /auth/me & /auth/exchange — GitHub OAuth only, zero manual PAT UI)
  try {
    const cachedCfg = JSON.parse(sessionStorage.getItem('latexnc_pub_cfg_v1') || 'null');
    if (cachedCfg && typeof cachedCfg === 'object') {
      if (cachedCfg.org) state.org = cachedCfg.org;
      if (cachedCfg.hubRepo) state.hubRepo = cachedCfg.hubRepo;
      if (cachedCfg.clientId && !oauthClientId) oauthClientId = cachedCfg.clientId;
    }
  } catch (_) {}
  updateLandingLinks();
  const redirectUri = `${location.origin}/`;

  function showOAuthError(msg) {
    if ($('oauth-loading-box')) $('oauth-loading-box').style.display = 'none';
    if (oauthClientId) {
      setupOAuthButton(oauthClientId);
      return;
    }
    if ($('oauth-oneclick-box')) $('oauth-oneclick-box').style.display = 'none';
    if ($('oauth-error-msg')) {
      const isEn = window.getUiLang() === 'en';
      $('oauth-error-msg').textContent = msg || (isEn
        ? 'Unable to reach the GitHub OAuth service right now. Please try again in a moment.'
        : 'Impossible de joindre le service GitHub OAuth pour le moment. Réessayez dans un instant.');
    }
    if ($('oauth-error-box')) $('oauth-error-box').style.display = 'flex';
  }

  function applyPublicConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    if (cfg.org) state.org = cfg.org;
    if (cfg.hubRepo) state.hubRepo = cfg.hubRepo;
    if (cfg.clientId) oauthClientId = cfg.clientId;
    try {
      sessionStorage.setItem('latexnc_pub_cfg_v1', JSON.stringify({
        org: state.org,
        hubRepo: state.hubRepo,
        clientId: oauthClientId,
      }));
    } catch (_) {}
    updateLandingLinks();
    if ($('oauth-loading-box')) $('oauth-loading-box').style.display = 'none';
    if (oauthClientId) {
      setupOAuthButton(oauthClientId);
    } else {
      showOAuthError();
    }
  }

  function setupOAuthButton(clientId) {
    if (!clientId) return;
    const startOAuthWithState = (scopes) => {
      const st = rtRandomHex(16);
      try { sessionStorage.setItem('latexnc_oauth_state', st); } catch (_) {}
      return `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${encodeURIComponent(scopes)}&state=${encodeURIComponent(st)}`;
    };
    window.lncStartGithubOAuth = (scopes = 'repo read:org read:user workflow') => {
      location.href = startOAuthWithState(scopes);
    };
    $('btn-oauth-login').href = '#';
    $('btn-oauth-login').onclick = (ev) => {
      ev.preventDefault();
      window.lncStartGithubOAuth('repo read:org read:user workflow');
    };
    if ($('oauth-loading-box')) $('oauth-loading-box').style.display = 'none';
    if ($('oauth-error-box')) $('oauth-error-box').style.display = 'none';
    $('oauth-oneclick-box').style.display = 'flex';
  }

  async function restoreSameOriginSession() {
    if (!oauthClientId && $('oauth-loading-box')) $('oauth-loading-box').style.display = 'block';
    if ($('oauth-error-box')) $('oauth-error-box').style.display = 'none';
    try {
      const r = await fetch('/auth/me', { credentials: 'same-origin' });
      const d = await r.json().catch(() => null);
      if (d && d.config) {
        applyPublicConfig(d.config);
      } else {
        // Fallback to lightweight /auth/config so OAuth 1-click sign-in stays available even if /auth/me had a transient error
        const cr = await fetch('/auth/config', { credentials: 'same-origin' }).catch(() => null);
        const cd = cr ? await cr.json().catch(() => null) : null;
        if (cd && cd.clientId) applyPublicConfig(cd);
        else showOAuthError((d && d.message) || '');
      }
      if (d && d.authenticated && d.user) return loginWithWorkerSession(d.user, d.isSiteAdmin, d.csrfToken, d.adminIds);
    } catch (_) {
      showOAuthError();
    }
  }
  if ($('btn-oauth-retry')) $('btn-oauth-retry').onclick = () => restoreSameOriginSession();

  if (oauthClientId) setupOAuthButton(oauthClientId);

  let handlingOAuthCode = false;
  const bootParams = new URLSearchParams(location.search);
  const bootCode = bootParams.get('code');
  const returnedState = bootParams.get('state') || '';
  if (bootCode) {
    handlingOAuthCode = true;
    history.replaceState({}, '', redirectUri);
    let expectedState = '';
    try {
      expectedState = sessionStorage.getItem('latexnc_oauth_state') || '';
      sessionStorage.removeItem('latexnc_oauth_state');
    } catch (_) {}
    if (!returnedState || !expectedState || returnedState !== expectedState) {
      toast('Connexion OAuth refusée : paramètre state invalide ou expiré (protection anti-CSRF). Veuillez réessayer.', 5500);
      restoreSameOriginSession();
    } else {
      toast('Connexion GitHub sécurisée en cours...');
      fetch('/auth/exchange', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: bootCode, redirect_uri: redirectUri }),
      })
        .then((r) => r.json())
        .then((d) => {
          if (d && d.ok && d.user) {
            return loginWithWorkerSession(d.user, d.isSiteAdmin, d.csrfToken, d.adminIds).then(() => {
              try {
                if (sessionStorage.getItem('latexnc_post_oauth_view') === 'trash') {
                  sessionStorage.removeItem('latexnc_post_oauth_view');
                  activateDashFilter('trash');
                }
              } catch (_) {}
            });
          }
          throw new Error((d && (d.message || d.error_description || d.error)) || 'Échec connexion OAuth');
        })
        .catch((e) => {
          toast(`Erreur connexion : ${e.message}`, 5000);
          restoreSameOriginSession();
        });
    }
  }
  if (!handlingOAuthCode) {
    restoreSameOriginSession();
  }
})();


(() => {
  const EN = {
    'Mes projets':'My projects','📁 Mes projets':'📁 My projects','📝 Éditeur':'📝 Editor','Éditeur':'Editor','🔔 Demandes':'🔔 Requests','🔐 Gérer les accès':'🔐 Manage access','Déconnexion':'Log out','Se déconnecter':'Log out',
    'Projets autorisés':'Authorized projects','Seuls les projets privés auxquels vous avez accès apparaissent ici.':'Only private projects you can access appear here.',
    '+ Nouveau projet privé':'+ New private project','↻ Actualiser':'↻ Refresh','Actualiser':'Refresh','Lecture seule':'Read only','Demandes d’accès en attente':'Pending access requests',
    'Projets privés de l’organisation auxquels vous êtes autorisé(e) à accéder.':'Private organization projects you are allowed to access.','Projet :':'Project:','+ Ajouter':'+ Add',
    '↻ Recompiler':'↻ Recompile','Recompiler':'Recompile','Compilation...':'Compiling...','Aperçu PDF prêt':'PDF preview ready','✓ Enregistré':'✓ Saved','Modification…':'Editing…','Sauvegarde…':'Saving…','⚠ Non enregistré':'⚠ Not saved',
    'Fermer':'Close','Annuler':'Cancel','Supprimer':'Delete','🗑 Supprimer':'🗑 Delete','Confirmer la suppression':'Confirm deletion','Comparer':'Compare','↺ Restaurer':'↺ Restore','↺ Restaurer cette version':'↺ Restore this version','Comparaison':'Comparison',
    'Zoom panneau':'Panel zoom','Projets':'Projects','Menu':'Menu','Historique':'History','Fichiers':'Files','Arborescence':'File tree','Plan du fichier':'File outline','Aucune section':'No sections',
    'Nouveau fichier':'New file','Nouveau dossier':'New folder','Importer':'Upload','Historique des versions':'Version history','Menu du projet':'Project menu','Télécharger':'Download','Actions':'Actions',
    'Paramètres de compilation':'Compile settings','Paramètres de l\'éditeur':'Editor settings','Compilateur':'Compiler','Document principal':'Main document','Thème global':'Global theme','Thème éditeur':'Editor theme','Taille police':'Font size','Interligne':'Line spacing',
    'Aperçu math':'Math preview','Langue':'Language','Retour à la ligne (Word wrap)':'Word wrap','Auto-complétion':'Autocomplete','Fermeture auto des accolades':'Auto-close brackets','Vérification syntaxique (lint)':'Syntax check (lint)','Correcteur orthographique':'Spell checker',
    'Sombre':'Dark','Clair':'Light','Large':'Wide','Éditeur seul':'Editor only','PDF seul':'PDF only','Éditeur + PDF':'Editor + PDF','Visuel':'Visual','Paragraphe':'Paragraph','Chapitre':'Chapter',
    'Suivant':'Next','Remplacer':'Replace','Tout':'All','Enregistrer':'Save','Logs & Sorties':'Logs & outputs','Problèmes':'Problems','Log brut':'Raw log','Prêt':'Ready','Aucun aperçu PDF':'No PDF preview','Recompiler maintenant':'Recompile now',
    'Mes Projets LaTeXNC':'My LaTeXNC projects','+ Nouveau projet':'+ New project','← Retour à l\'éditeur':'← Back to editor','Tous les projets':'All projects','Nom du projet':'Project name','Modifié':'Modified','Recherche projet':'Project search','Révision':'Review','Nommées':'Named','Équipe (GitHub)':'Team (GitHub)','Largeur':'Width','Hauteur':'Height','Locaux':'Local','Partagés':'Shared',
    '✉️ Demander l’accès (connexion GitHub)':'✉️ Request access (GitHub sign-in)','🔑 Se connecter avec GitHub':'🔑 Sign in with GitHub','Se connecter →':'Sign in →','Appliquer':'Apply','Configuration de l’organisation':'Organization setup','☀ Thème':'☀ Theme',
    'Statistiques & Nombre de mots':'Statistics & word count','Chargement de l’historique...':'Loading history...','Chargement du diff...':'Loading diff...','Aucune différence sur ce fichier.':'No differences in this file.',
    'Annuler (Ctrl+Z)':'Undo (Ctrl+Z)','Rétablir (Ctrl+Y)':'Redo (Ctrl+Y)','Changer de thème (Clair / Sombre)':'Change theme (Light / Dark)','Télécharger le PDF':'Download PDF','Recompiler le PDF':'Recompile PDF','Rechercher...':'Search...','Remplacer par...':'Replace with...','Rechercher un projet...':'Search for a project...',
    'Nouveau fichier, dossier ou importer':'New file, folder or upload','Trier par':'Sort by','Nom':'Name','Type de fichier':'File type','Trier':'Sort','Fermer le panneau latéral':'Close side panel','Tout replier / déplier':'Collapse / expand all','Options':'Options','Renommer':'Rename','Télécharger (.zip)':'Download (.zip)',
    '📄 Nouveau fichier':'📄 New file','📁 Nouveau dossier':'📁 New folder','✎ Renommer':'✎ Rename','⬇ Télécharger':'⬇ Download','↗ Déplacer vers…':'↗ Move to…','✎ Renommer le dossier':'✎ Rename folder','🗑 Supprimer le dossier':'🗑 Delete folder',
    '📄 Nouveau fichier dans ce dossier':'📄 New file in this folder','📁 Nouveau dossier dans ce dossier':'📁 New folder in this folder','⬆ Importer dans ce dossier':'⬆ Upload into this folder','⬆ Importer des fichiers':'⬆ Upload files',
    'Tout sélectionner':'Select all','Tout sélectionner (mes projets)':'Select all (my projects)','✎ Renommer':'✎ Rename','Ouvrir →':'Open →','Nouveau projet privé LaTeXNC':'New private LaTeXNC project','📂 Importer (.zip / dossier / fichiers)':'📂 Import (.zip / folder / files)','📝 Coller du code':'📝 Paste code','📄 Nouveau modèle':'📄 New template','Modèle de départ':'Starter template','✓ Créer et ouvrir':'✓ Create & open','Supprimer le(s) projet(s)':'Delete project(s)','🗑 Supprimer définitivement':'🗑 Delete permanently','✕ Vider':'✕ Clear','Aucun projet ne correspond à la recherche.':'No matching projects.',
    '🤝 Communauté & Demandes':'🤝 Community & Requests','🛡 Modération':'🛡 Moderation','🔒 Projets privés (personnels)':'🔒 Private projects (personal)','👥 Mes projets partagés (Propriétaire)':'👥 My shared projects (Owner)','🤝 Projets partagés avec moi':'🤝 Shared with me','👥 Collaborateurs':'👥 Collaborators','+ Inviter':'+ Invite','✕ Retirer':'✕ Remove','🚫 Bannir':'🚫 Ban','✓ Débannir':'✓ Unban','Demandes de collaboration reçues':'Incoming collaboration requests','Rechercher un profil GitHub...':'Search a GitHub profile...','🛡 Modération LaTeXNC (Administrateur)':'🛡 LaTeXNC Moderation (Administrator)','Collaborateurs actuels de ce projet (modifier les droits ou retirer)':'Current collaborators on this project (change role or remove)','Ajouter un collaborateur':'Add a collaborator','🔒 Privé':'🔒 Private','Membre':'Member','Admin':'Admin',
    'Tous':'All','Vos projets':'Your projects','Partagés avec vous':'Shared with you','Privé':'Private','Partagé · Édition':'Shared · Edit','Partagé · Lecture':'Shared · Read-only',
    'Communauté & Demandes':'Community & Requests','Modération':'Moderation','Modération LaTeXNC (Administrateur)':'LaTeXNC Moderation (Administrator)','Collaborateurs':'Collaborators',
    'Titre':'Title','Propriétaire':'Owner','Dernière modification':'Last modified','Dernière modification ↓':'Last modified ↓','Dernière modification ↑':'Last modified ↑',
    'Paramètres de l’éditeur':'Editor settings','Couleurs du code':'Code colors','Zoom du code':'Code zoom','Fermeture auto des paires':'Auto-close pairs','Aperçu math au survol':'Math preview on hover',
    'Retour à Mes projets (Accueil)':'Back to My projects (Home)','Retour à Mes projets':'Back to My projects',
    'Paramètres de l\'éditeur (Couleurs du code, Zoom, Aperçu math)':'Editor settings (Code colors, Zoom, Math preview)',
    'Thème de l\'éditeur de code (indépendant du thème global)':'Code editor theme (independent of global theme)',
    'Zoom indépendant du code (ou Ctrl + Molette)':'Independent code zoom (or Ctrl + Wheel)',
    'Zoom indépendant de la visualisation PDF (ou Ctrl + Molette)':'Independent PDF zoom (or Ctrl + Wheel)',
    'Réduire la police du code':'Decrease code font size','Agrandir la police du code':'Increase code font size',
    'Dézoomer le PDF':'Zoom out PDF','Zoomer le PDF':'Zoom in PDF','Dézoomer la colonne fichiers':'Zoom out file tree','Zoomer la colonne fichiers':'Zoom in file tree',
    'Collaborateurs connectés en direct':'Live collaborators','Télécharger le fichier .zip':'Download .zip file','Télécharger les sources du projet (.zip)':'Download project sources (.zip)',
    'Télécharger le projet (.zip)':'Download project (.zip)','Plus d’options':'More options','Sélectionner':'Select','☀ Clair':'☀ Light','🌙 Sombre':'🌙 Dark',
    'Gras (Ctrl+B)':'Bold (Ctrl+B)','Italique (Ctrl+I)':'Italic (Ctrl+I)','Math en ligne ($...$)':'Inline math ($...$)','Équation en bloc (\\[...\\])':'Display equation (\\[...\\])',
    'Palette de symboles LaTeX':'LaTeX symbol palette','Insérer un lien (\\href)':'Insert link (\\href)','Référence croisée (\\ref)':'Cross-reference (\\ref)','Citation (\\cite)':'Citation (\\cite)',
    'Insérer une figure':'Insert figure','Insérer un tableau':'Insert table','Liste à puces (itemize)':'Bulleted list (itemize)','Liste numérotée (enumerate)':'Numbered list (enumerate)',
    'Commenter / décommenter (Ctrl+/)':'Comment / uncomment (Ctrl+/)','Insérer une section / titre (TT)':'Insert section / heading (TT)',
    'Replier / déplier les fichiers':'Collapse / expand files','Replier / déplier le plan':'Collapse / expand outline','Glisser verticalement pour redimensionner Fichiers / Plan':'Drag vertically to resize Files / Outline',
    'Vos projets privés personnels, vos projets partagés dont vous êtes propriétaire, et les projets partagés avec vous.':'Your personal private projects, shared projects you own, and projects shared with you.',
    'Aucun projet dans cette catégorie.':'No projects in this category.',
    'Les membres souhaitant collaborer sur vos projets apparaissent ici. Cochez les projets et droits à accorder.':'Members requesting to collaborate on your projects appear here. Select projects and permissions to grant.',
    'Membres inscrits sur LaTeXNC — Demander à collaborer':'Registered LaTeXNC members — Request collaboration',
    'Cliquez sur un ou plusieurs profils GitHub inscrits sur LaTeXNC pour leur envoyer une demande de collaboration.':'Click one or more registered GitHub profiles on LaTeXNC to send a collaboration request.',
    'Message optionnel (ex: Projet MATH-H-301, groupe 4)':'Optional message (e.g. Project MATH-H-301, group 4)','Envoyer une demande':'Send request',
    'Gérez les utilisateurs inscrits et bannissez/débannissez des comptes GitHub en cas d’abus. Vous seul disposez de ces droits.':'Manage registered users and ban/unban GitHub accounts in case of abuse. Only you have these permissions.',
    'Filtrer les utilisateurs...':'Filter users...','Bannir un @login GitHub...':'Ban a GitHub @login...','Bannir':'Ban','Débannir':'Unban',
    'Rechercher un profil ou saisir un @login...':'Search a profile or enter a @login...','Login GitHub sélectionné ou saisi (ex: prenom-nom)':'Selected or typed GitHub login (e.g. first-last)','Lecture & Écriture':'Read & Write',
    'Connectez-vous avec votre compte GitHub':'Sign in with your GitHub account','Se connecter avec GitHub':'Sign in with GitHub','LaTeXNC Web — Éditeur LaTeX collaboratif':'LaTeXNC Web — Collaborative LaTeX Editor',
    'Connexion officielle GitHub OAuth en 1 clic — vos projets privés restent 100 % privés et votre abonnement GitHub Copilot est directement compatible.':'Official 1-click GitHub OAuth sign-in — your private projects remain 100% private and your GitHub Copilot subscription works out of the box.',
    'Chargement…':'Loading…',
    'Votre clé est scellée côté serveur dans un cookie HttpOnly chiffré (aucun stockage dans localStorage) et vos invitations sont acceptées automatiquement.':'Your token is sealed server-side in an encrypted HttpOnly cookie (never stored in localStorage) and your invitations are accepted automatically.',
    'Accès suspendu':'Access suspended','Votre compte GitHub a été banni de LaTeXNC par l’administrateur.':'Your GitHub account has been banned from LaTeXNC by the administrator.',
    'Importer (.zip / dossier / fichiers)':'Import (.zip / folder / files)','Coller du code':'Paste code','Nouveau modèle':'New template','Rapport ULB':'ULB Report',
    'Déposez vos fichiers ou dossiers pour importer':'Drop files or folders to upload','Configuration du hub LaTeXNC':'LaTeXNC hub configuration','Organisation / propriétaire du hub':'Hub organization / owner',
    'Plan':'Outline','Inviter':'Invite','Espace de travail personnel':'Personal workspace','Espace de travail partagé':'Shared workspace',
    'Rechercher un fichier...':'Search files...','Rechercher dans les fichiers':'Search files','Changer de projet':'Switch project',
    'Collaborateurs actuels de ce projet':'Current project collaborators',
    'Communauté & Invitations':'Community & Invitations','Invitations reçues':'Incoming invitations',
    'Décochez les projets que vous ne souhaitez pas rejoindre, puis validez votre choix en 1 clic.':'Uncheck any projects you do not wish to join, then confirm your choice in 1 click.',
    'Inviter des membres sur vos projets':'Invite members to your projects',
    '1. Sélectionnez un ou plusieurs membres · 2. Cochez les projets à partager · 3. Envoyez l’invitation.':'1. Select one or more members · 2. Check projects to share · 3. Send invitation.',
    'Vos projets à partager':'Your projects to share','Ou saisir un @login GitHub directement...':'Or type a GitHub @login directly...',
    'Invitations de collaboration en attente':'Pending collaboration invitations',
    'Réduire la colonne':'Collapse sidebar','Ajouter dans ce dossier':'Add to this folder','Aucun fichier correspondant':'No matching files',
    '· Espace privé personnel & collaboration en équipe':'· Personal private workspace & team collaboration',
    'Accédez immédiatement à votre':'Get immediate access to your','espace privé personnel':'personal private workspace',
    '(stocké en privé sur votre propre GitHub), créez ou importez vos projets LaTeX (':'(stored privately on your own GitHub), create or import your LaTeX projects (',
    ', dossiers, modèles) et collaborez en direct avec d’autres membres LaTeXNC.':', folders, templates) and collaborate live with other LaTeXNC members.',
    '1. Obtenir ma clé d’accès GitHub':'1. Get my GitHub access token','en bas de la page GitHub)':'at the bottom of the GitHub page)',
    '2. Collez votre clé d\'accès GitHub (ghp_...)':'2. Paste your GitHub access token (ghp_...)',
    'Traduit l’interface uniquement — votre code LaTeX, vos formules et vos noms de fichiers restent intacts.':'Translates the interface only — your LaTeX code, formulas and file names remain untouched.',
    'Supprimer (':'Delete (','Inviter (':'Invite (','Collaborateurs —':'Collaborators —',
    'En attente':'Pending','Actif':'Active','🚫 Banni':'🚫 Banned','Admin (vous)':'Admin (you)','En direct':'Live',
    'Importer des fichiers…':'Upload files…','Importer un dossier…':'Upload a folder…',
    '⬆ Importer des fichiers…':'⬆ Upload files…','⬆ Importer des fichiers dans ce dossier…':'⬆ Upload files into this folder…',
    '📂 Importer un dossier…':'📂 Upload a folder…','📂 Importer un dossier dans ce dossier…':'📂 Upload a folder into this folder…',
    '0 sélectionné(s)':'0 selected',
    '— vous pouvez consulter les fichiers, voir l’historique et le PDF, mais pas modifier.':'— you can view files, history and the PDF, but cannot edit.',
    'pour afficher le PDF. Vos modifications sont enregistrées automatiquement et synchronisées en direct avec l’équipe.':'to display the PDF. Your changes are saved automatically and synced live with the team.',
    'Glissez une archive':'Drop an','Overleaf, un dossier ou des fichiers ici':'Overleaf archive, a folder or files here',
    'ou cliquez pour sélectionner (':'or click to select (',
    'Ex: Rapport_Analyse_Numerique':'e.g. Numerical_Analysis_Report',
    'Glisser horizontalement pour redimensionner Fichiers / Code':'Drag horizontally to resize Files / Code',
    'Cliquez pour masquer/afficher le panneau Fichiers':'Click to hide/show the Files panel',
    'Glisser horizontalement pour redimensionner Code / Aperçu PDF':'Drag horizontally to resize Code / PDF Preview',
    'Cliquez pour masquer/afficher l’aperçu PDF':'Click to hide/show PDF preview',
    'Recompiler le PDF (compilation rapide HTTPS via latex.ytotech.com / texlive.net sans stockage permanent)':'Recompile PDF (fast HTTPS compilation via latex.ytotech.com / texlive.net without permanent storage)',
    'Aucun collaborateur sur ce projet (projet strictement privé).':'No collaborators on this project (strictly private project).',
    'Aucun autre profil LaTeXNC trouvé — vous pouvez saisir directement un login GitHub ci-dessous.':'No other LaTeXNC profile found — you can type a GitHub login directly below.',
    'Aucun autre profil inscrit trouvé.':'No other registered profile found.',
    'Aucun utilisateur inscrit trouvé.':'No registered users found.',
    'Aucun projet pour l’instant. Cliquez sur':'No projects yet. Click',
    'pour créer votre premier projet LaTeX privé (ou importez un':'to create your first private LaTeX project (or import an',
    'Overleaf).':'Overleaf archive).',
    'Chargement de vos projets...':'Loading your projects...','Chargement des collaborateurs…':'Loading collaborators…',
    'Cliquez sur Recompiler':'Click Recompile','Connexion...':'Signing in...','Création…':'Creating…',
    'Synchronisation en direct chiffrée active':'Encrypted live sync active',
    '⚠ Erreur compilation':'⚠ Compile error','⚠ Erreur compilation TeX Live':'⚠ TeX Live compile error',
    'Déconnecté':'Signed out','Déplacement en cours...':'Moving...','Projet vide.':'Empty project.','Renommage du projet...':'Renaming project...',
    'Connexion GitHub sécurisée en cours...':'Secure GitHub sign-in in progress...',
    'Connexion OAuth refusée : paramètre state invalide ou expiré (protection anti-CSRF). Veuillez réessayer.':'OAuth sign-in rejected: invalid or expired state parameter (CSRF protection). Please try again.',
    'Impossible de déplacer un dossier dans lui-même.':'Cannot move a folder into itself.',
    'Seul le propriétaire peut gérer les collaborateurs de ce projet.':'Only the owner can manage collaborators on this project.',
    'Seul le propriétaire peut renommer ce projet.':'Only the owner can rename this project.',
    'Seul le propriétaire peut supprimer ce projet.':'Only the owner can delete this project.',
    'Sélectionnez un profil ou saisissez un login GitHub.':'Select a profile or enter a GitHub login.',
    'Vous ne pouvez pas vous bannir vous-même.':'You cannot ban yourself.',
    '✓ Enregistré sur GitHub':'✓ Saved to GitHub',
    '✓ PDF compilé avec toutes les figures !':'✓ PDF compiled with all figures!',
    '✓ Version restaurée ! Compilation PDF lancée...':'✓ Version restored! PDF compilation started...',
    'Aucun PDF compilé sur GitHub pour ce projet — ouvrez-le et cliquez sur Recompiler.':'No compiled PDF on GitHub for this project — open it and click Recompile.',
    'Rechercher dans tout le projet':'Search across project','Rechercher dans tout le projet (Ctrl+Shift+F)':'Search across project (Ctrl+Shift+F)',
    'Rechercher dans tous les fichiers (.tex, .bib)...':'Search across all files (.tex, .bib)...',
    'Importer une citation par DOI':'Import citation by DOI','Importer une citation BibTeX depuis un DOI':'Import BibTeX citation from a DOI',
    'Collez un DOI ou un lien doi.org (ex: 10.1016/j.ijthermalsci.2003.10.003)':'Paste a DOI or doi.org link (e.g. 10.1016/j.ijthermalsci.2003.10.003)',
    '+ Ajouter à la bibliographie':'+ Add to bibliography',
    'Convertir en tableau LaTeX':'Convert to LaTeX table',
    'Nombre de mots et de pages':'Word and page count',
    '✓ Tableau converti en LaTeX (booktabs)':'✓ Table converted to LaTeX (booktabs)',
    '✓ Citation BibTeX ajoutée !':'✓ BibTeX citation added!',
    'Saisissez un DOI.':'Enter a DOI.',
    ', un fichier Word (':', a Word file (',
    '), un dossier ou des fichiers ici':'), a folder or files here',
    'Format .doc ancien non supporté : enregistrez-le en .docx dans Word puis glissez-le ici.':'Legacy .doc format is not supported: save as .docx in Word and drop it here.',
    'Vérificateur avant rendu':'Pre-submission checker','Vérificateur express avant rendu (citations, références, images)':'Express preflight check (citations, references, images)',
    'Exporter le document en Word (.docx)':'Export document to Word (.docx)','Exporter en Word (.docx)':'Export to Word (.docx)',
    'Rechercher dans l’aperçu PDF (Ctrl+F)':'Search in PDF preview (Ctrl+F)','Rechercher dans le PDF...':'Search in PDF...',
    'Occurrence précédente':'Previous match','Occurrence suivante':'Next match','Document vide.':'Empty document.',
    'Replier':'Fold','Déplier':'Unfold',
    'Exporter & Vérificateur':'Export & Checker','Télécharger le PDF (.pdf)':'Download PDF (.pdf)',
    'Options de compilation':'Compile options','Recompilation auto':'Auto compile','Recompilation auto (3 s)':'Auto compile (3 s)',
    'Sans images (rapide)':'Skip images (draft mode)',
    'Barre de mise en forme':'Formatting toolbar','Afficher ou masquer la barre de mise en forme':'Show or hide formatting toolbar',
    'Recompiler automatiquement après 3 s de pause':'Automatically recompile after a 3 s pause',
    'Aller à une page du PDF':'Jump to a PDF page','Numéro de page':'Page number','Plein écran PDF':'PDF fullscreen',
    'Compilez d’abord le projet pour télécharger le PDF.':'Compile the project first to download the PDF.',
    '✓ Recompilation auto activée (3 s)':'✓ Auto compile enabled (3 s)','Recompilation auto désactivée':'Auto compile disabled',
    '✓ Mode rapide activé (sans images)':'✓ Draft mode enabled (skip images)','Mode normal activé (avec images)':'Normal mode enabled (with images)',
    'Tous les projets':'All projects','Vos projets':'Your projects','Partagés avec vous':'Shared with you','Invitations':'Invitations','Modération':'Moderation',
    'Vos projets privés personnels, vos projets partagés et vos collaborations.':'Your personal private projects, shared projects and collaborations.',
    'Rechercher dans tous les projets...':'Search in all projects...',
    'Changer de thème':'Switch theme','Passer en mode clair':'Switch to light mode','Passer en mode sombre':'Switch to dark mode',
    'Révision':'Review','Ouvrir le panneau Révision (Suivi des modifications & Commentaires)':'Open Review panel (Track Changes & Comments)',
    'Suivi des modifications':'Track Changes','Pour moi':'For you','Pour tous':'For everyone',
    'Mode d\'édition':'Editing mode','Mode édition':'Editing mode','Mode suggestion actif':'Reviewing mode on',
    'Édition':'Editing','Modifier le contenu directement':'Edit content directly',
    'Suggestion':'Reviewing','Les modifications deviennent des suggestions':'Edits become suggestions',
    '+ Commentaire':'+ Add Comment','+ Commenter':'+ Add Comment',
    'Ajouter un commentaire sur la sélection':'Add comment on selection',
    'Ajouter un commentaire sur la ligne ou sélection':'Add comment on line or selection',
    'Écrire un commentaire...':'Write a comment...','Publier':'Post',
    '✓ Tout accepter':'✓ Accept all','✕ Tout rejeter':'✕ Reject all','✕ Tout refuser':'✕ Reject all',
    'Suggestions':'Suggestions','Couleurs du code':'Code colors','Thème Code / Visuel':'Code / Visual theme','Clair':'Light','Sombre':'Dark',
    'Paramètres de l\'éditeur':'Editor settings','Paramètres de l’éditeur':'Editor settings',
    'Paramètres de l\'éditeur (Couleurs du code, Zoom, Aperçu math)':'Editor settings (Code/Visual theme, Zoom, Math preview)',
    'Thème de l\'éditeur de code (indépendant du thème global)':'Code editor theme (independent from site theme)',
    'Thème de l\'éditeur (Code et Visuel)':'Editor theme (Code and Visual)',
    'Citation (\\cite)':'Citation (\\cite)','Référence croisée (\\ref)':'Cross-reference (\\ref)',
    'Insérer un lien (\\href)':'Insert link (\\href)','Équation en bloc (\\[...\\])':'Display equation (\\[...\\])',
    'Commentaire...':'Comment...',
    'Commentaire sur cette ligne (optionnel)...':'Comment...',
    'Modifier la ligne ici pour proposer un remplacement...':'Edit line here to propose a replacement...',
    'Nouvelle ligne proposée :':'Proposed replacement line:',
    'Code LaTeX (main.tex)':'LaTeX Code (main.tex)',
    'Cliquez sur une erreur ci-dessous pour sauter directement à la ligne concernée dans le code.':'Click an error below to jump directly to the relevant line in the code.',
    'Retirer immédiatement de LaTeXNC':'Remove immediately from LaTeXNC',
    'Suppression définitive GitHub':'Permanent GitHub deletion',
    ': archive le dépôt et le retire de la liste pour tout le monde sans reconnexion.':': archives the repository and removes it from the list for everyone without re-authenticating.',
    '⚠ Tout le contenu des dossiers sélectionnés sera également supprimé (visible dans l’Historique).':'⚠ All contents of the selected folders will also be deleted (still recoverable in History).',
    'En attente':'Pending','Traités':'Resolved','Commenter chaque ligne et proposer un remplacement':'Comment on any line and suggest a replacement',
    'Retour à la ligne auto':'Auto word wrap','Activer ou désactiver le retour à la ligne automatique':'Toggle automatic word wrap',
    'Recompilation auto désactivée sur les projets partagés':'Auto-compile is disabled on shared projects',
    'Désactivée sur les projets partagés':'Disabled on shared projects',
    'Aucun compilateur disponible pour le moment (vérifiez Render ou réessayez dans quelques secondes).':'No compiler available right now (check Render or try again in a few seconds).',
    '⚠ Compilateur indisponible':'⚠ Compiler unavailable',
    'Télécharger les sources (.zip)':'Download source (.zip)',
    'Rechercher dans le PDF':'Search in PDF',
    'Aperçu math (Math preview)':'Math preview',
    'Cliquez sur':'Click','(cliquez sur':'(click',
    'Souligné':'Underline','Citation parenthèses':'Parenthetical citation','Citation':'Citation',
    'Référence croisée':'Cross-reference','Référence équation':'Equation reference',
    'Étiquette':'Label','Légende':'Caption','Racine carrée':'Square root','Intégrale':'Integral',
    'Dérivée partielle ∂':'Partial derivative ∂','Équation numérotée':'Numbered equation',
    'Équations alignées':'Aligned equations','Liste à puces':'Bulleted list','Liste numérotée':'Numbered list',
    'Système / cas':'Cases / system','Élément de liste':'List item','Valeur + unité (siunitx)':'Value + unit (siunitx)',
    'Bloc figure':'Figure block','Bloc tableau':'Table block','Paquet LaTeX':'LaTeX package',
    'Gras':'Bold','Italique':'Italic','Somme':'Sum','Saut de page':'Page break',
    'Dossier de destination (vide = racine) :':'Destination folder (empty = root):',
    'Nom du nouveau dossier (ex: images, figures, chapitres) :':'New folder name (e.g. images, figures, chapters):',
    'Chemin du nouveau fichier (ex: chapitres/intro.tex) :':'New file path (e.g. chapters/intro.tex):',
    'Restaurer cette version antérieure ? Un nouveau commit de restauration sera créé (aucun historique perdu).':'Restore this earlier version? A new restore commit will be created (no history lost).',
    'Compilation en cours...':'Compiling...','Enregistrement...':'Saving...','Modifications non enregistrées':'Unsaved changes',
    'Compilation rapide (YtoTech)…':'Fast compile (YtoTech)…','Compilation serveur privé (Render)…':'Private server compile (Render)…',
    'Corbeille':'Trash','Vider la corbeille':'Empty trash','Mettre à la corbeille':'Trash','Restaurer':'Restore','Supprimer définitivement':'Delete permanently',
    'Archives':'Archive','Archiver':'Archive','Désarchiver':'Unarchive','Archivé':'Archived','Étiquettes':'Tags','Nouvelle étiquette':'New tag','Nouvelle étiquette…':'New tag…','Modifier l’étiquette':'Edit tag','Options de l’étiquette':'Tag options','Aucune étiquette. Créez-en une ci-dessous.':'No tags yet. Create one below.','Nom de l’étiquette':'Tag name','Couleur':'Color','Non classés':'Uncategorized','Ex: ULB, Mémoire, Cours…':'e.g. ULB, Thesis, Courses…',
    'Les projets archivés restent accessibles ici pour les propriétaires comme pour les collaborateurs.':'Archived projects remain accessible here for both owners and collaborators.','Projets actifs sans étiquette attribuée.':'Active projects with no tag assigned.',
    'Télécharger les projets sélectionnés (.zip)':'Download selected projects (.zip)','Gérer les étiquettes des projets sélectionnés':'Manage tags for selected projects',
    'Seul le propriétaire peut archiver ce projet.':'Only the owner can archive this project.','Seul le propriétaire peut désarchiver ce projet.':'Only the owner can unarchive this project.',
    '✓ Projet archivé':'✓ Project archived','✓ Projet désarchivé':'✓ Project unarchived','Aucun fichier à télécharger.':'No files to download.','Aucun projet archivé.':'No archived projects.',
    'La corbeille est vide.':'Trash is empty.','Restaurez ce projet pour l’ouvrir.':'Restore this project to open it.',
    'Les projets supprimés restent ici jusqu’à ce que vous les restauriez ou vidiez la corbeille.':'Deleted projects stay here until you restore them or empty the trash.',
    '✓ Projet déplacé dans la corbeille':'✓ Project moved to trash','✓ Projet restauré':'✓ Project restored',
    'Glissez vos fichiers, dossiers ou .zip ici':'Drag files, folders or .zip archives here',
    'ou choisissez depuis votre appareil':'or choose from your device',
    'Fichiers / .zip':'Files / .zip','Dossier':'Folder','Dossier vide.':'Empty folder.','Finalisation du commit…':'Finalizing commit…',
    'Ajouter un commentaire / Révision':'Add comment / Review','Éditeur visuel':'Visual Editor','Équation LaTeX':'LaTeX Equation','Appliquer':'Apply','Mode d\'affichage':'Editor view mode',
    'IA':'AI','Assistant IA Copilot (Ctrl+Shift+A)':'AI Copilot Assistant (Ctrl+Shift+A)','Assistant IA LaTeXNC':'LaTeXNC AI Assistant','Fournisseurs IA & clés API personnelles':'AI providers & personal API keys','Choisir le fournisseur et le modèle IA':'Select AI provider and model','Historique des discussions':'Chat history','Nouvelle discussion':'New chat','Fermer l’assistant IA':'Close AI assistant','Glisser horizontalement pour redimensionner Aperçu PDF / Assistant IA':'Drag horizontally to resize PDF Preview / AI Assistant',
    'Demandez à l’IA de rédiger, corriger ou modifier votre LaTeX…':'Ask AI to write, fix, or edit your LaTeX…','Demandez à l’IA ou déposez un fichier…':'Ask AI or drop a file…','Posez n’importe quelle question':'Ask anything','Joindre un fichier ou une image':'Attach a file or image','Mode IA (Agent / Ask)':'AI mode (Agent / Ask)','Modèle…':'Model…','Envoyer':'Send','Arrêter':'Stop','Mode d’application IA':'AI apply mode',
    'Corriger avec l’IA':'Fix with AI','Fournisseurs IA & clés personnelles':'AI Providers & Personal Keys','Accepter':'Accept','Refuser':'Reject','Garder':'Keep','Supprimer la clé':'Remove key','Reconnecter via GitHub OAuth →':'Reconnect via GitHub OAuth →',
    'Demander confirmation avant d’appliquer une modification':'Ask before applying edits','Appliquer automatiquement les modifications (annulable en 1 clic)':'Auto-apply edits (1-click undo)','Appliquer automatiquement éditions & créations (annulable en 1 clic)':'Auto-apply edits & creations (1-click undo)',
    'Enregistrer':'Save','↻ Actualiser les modèles':'↻ Refresh models','Non configuré':'Not configured','Vérification…':'Checking…','(AI Studio — niveau gratuit)':'(AI Studio — free tier)',
    'Navigation mobile':'Mobile navigation','Propositions de révision':'Review proposals','Fermeture auto des paires ({}, [], (), $$, \\begin)':'Auto-close pairs ({}, [], (), $$, \\begin)',
    '✓ PDF à jour':'✓ PDF up to date','Formule trop longue pour l’aperçu':'Formula too long to preview','Rendu de l’équation…':'Rendering equation…',
    'Nombre de mots et de pages du PDF compilé':'Word and page count of compiled PDF','Nombre de mots estimé depuis le code LaTeX':'Estimated word count from LaTeX source',
    'Saisissez au moins 2 caractères pour rechercher dans tout le projet.':'Type at least 2 characters to search across the project.','Aucun résultat trouvé.':'No results found.',
    'Non enregistré':'Not saved','Erreur compilation':'Compile error','Erreur compilation TeX Live':'TeX Live compile error','Compilateur indisponible':'Compiler unavailable',
    'Banni':'Banned','Autoriser la suppression sur GitHub':'Authorize deletion on GitHub','Retirer & archiver maintenant':'Remove & archive now',
    'Tout le contenu des dossiers sélectionnés sera également supprimé (visible dans l’Historique).':'All contents of the selected folders will also be deleted (still recoverable in History).',
    'Compilation du PDF en cours…':'Compiling PDF…','Aucun fichier .tex trouvé dans ce projet.':'No .tex file found in this project.',
    'Erreur de compilation LaTeX — ouvrez le projet pour voir les erreurs.':'LaTeX compile error — open the project to see the errors.',
    'Tout est prêt pour le rendu ! Toutes les citations, références et images sont valides.':'All set to submit! All citations, references, and images are valid.',
    'Mode présentation':'Presentation mode','Mode présentation (diaporama)':'Presentation mode (slideshow)','Présentation':'Present',
    'Contrôles de présentation':'Presentation controls','Diapositive précédente':'Previous slide','Diapositive précédente (←)':'Previous slide (←)',
    'Diapositive suivante':'Next slide','Diapositive suivante (→ / Espace)':'Next slide (→ / Space)',
    'Pointeur laser':'Laser pointer','Pointeur laser (L)':'Laser pointer (L)',
    'Écran noir':'Black screen','Écran noir (B)':'Black screen (B)',
    'Quitter la présentation':'Exit presentation','Quitter la présentation (Échap)':'Exit presentation (Esc)',
    'Compilez d’abord le PDF pour lancer le mode présentation.':'Compile the PDF first to start presentation mode.',
    'Paramètres':'Settings','Serveur de compilation LaTeX':'LaTeX compilation server',
    'Choisissez où vos fichiers sont envoyés lors de la compilation PDF. Pour des documents confidentiels, utilisez un mode privé afin de ne jamais passer par un serveur externe.':'Choose where your files are sent when compiling PDFs. For sensitive documents, use a private mode so your files are never sent to a third-party server.',
    'Automatique (par défaut)':'Automatic (default)',
    'Rapide : utilise tous les compilateurs disponibles (YtoTech, notre serveur privé Render, TeXLive.net et GitHub Actions).':'Fast: uses all available compilers (YtoTech, our private Render server, TeXLive.net, and GitHub Actions).',
    'Serveur privé confidentiel (Render)':'Private confidential server (Render)',
    'Compile strictement avec un compilateur LaTeX tournant sur notre serveur, sans envoyer vos fichiers à un serveur tiers externe.':'Compiles strictly with a LaTeX compiler running on our server, without sending your files to any third-party server.',
    'GitHub Actions (dépôt privé)':'GitHub Actions (private repo)',
    'Compile directement sur votre dépôt privé GitHub via le workflow compile.yml, sans passer par un autre serveur.':'Compiles directly on your private GitHub repository via compile.yml without using any other server.',
    'Compilateur : Automatique':'Compiler: Automatic','Compilateur : Privé (Render)':'Compiler: Private (Render)',
    'Compilateur : GitHub Actions':'Compiler: GitHub Actions',
    'Compilation GitHub Actions (privé)…':'GitHub Actions compile (private)…',
    'Serveur privé Render indisponible pour le moment (aucun envoi vers un serveur externe).':'Private Render server unavailable right now (no files sent to external servers).',
    'Serveur privé indisponible (aucun envoi vers un serveur externe).':'Private server unavailable (no files sent to external servers).',
    'GitHub Actions nécessite un accès en écriture au projet.':'GitHub Actions requires write access to the project.',
    'Mode GitHub Actions actif : ouvrez le projet pour compiler via votre dépôt privé.':'GitHub Actions mode active: open the project to compile via your private repo.',
    'Délai GitHub Actions dépassé':'GitHub Actions timed out',
    'GitHub Actions refusé (vérifiez que Actions est activé sur le dépôt et reconnectez-vous si besoin).':'GitHub Actions denied (check that Actions is enabled on the repo and sign in again if needed).',
    'Impossible de déclencher GitHub Actions (vérifiez le workflow compile.yml sur votre dépôt).':'Could not trigger GitHub Actions (check the compile.yml workflow in your repository).',
    'Compilation rapide (TeXLive.net)…':'Fast compile (TeXLive.net)…',
    'GitHub Actions inaccessible':'GitHub Actions unavailable',
    'Erreur GitHub Actions':'GitHub Actions error',
    '✓ PDF compilé via GitHub Actions !':'✓ PDF compiled via GitHub Actions!',
    'GitHub Actions est désactivé ou non autorisé sur ce dépôt (vérifiez les réglages Actions du dépôt).':'GitHub Actions is disabled or unauthorized on this repo (check repo Actions settings).',
    'Connexion officielle GitHub OAuth — vos projets restent 100 % privés et compatibles avec GitHub Copilot.':'Official GitHub OAuth sign-in — your projects stay 100% private and work with GitHub Copilot.',
    'Dépôts privés GitHub':'Private GitHub repos','TeX Live & SyncTeX':'TeX Live & SyncTeX','Copilot IA intégré':'Built-in Copilot AI'
  };
  const PAT = [
    [/^(\d+) sélectionné\(s\)$/, '$1 selected'], [/^✓ (.+) créé$/, '✓ $1 created'], [/^✓ (\d+) élément\(s\) supprimé\(s\)$/, '✓ $1 item(s) deleted'],
    [/^✓ (\d+) élément\(s\) déplacé\(s\)$/, '✓ $1 item(s) moved'], [/^Version (\w+) vs Actuel$/, 'Version $1 vs Current'], [/^Erreur : (.+)$/, 'Error: $1'], [/^✓ Dossier « (.+) » créé$/, '✓ Folder "$1" created'],
    [/^Supprimer \((\d+)\)$/, 'Delete ($1)'], [/^Envoyer une demande \((\d+)\)$/, 'Send request ($1)'], [/^Inviter \((.+)\)$/, 'Invite ($1)'],
    [/^✓ (\d+) invitation\(s\) envoyée\(s\) ! L’invité peut maintenant les accepter dans LaTeXNC\.$/, '✓ $1 invitation(s) sent! The invitee can now accept them in LaTeXNC.'],
    [/^✓ Invitation envoyée à @(.+)$/, '✓ Invitation sent to @$1'],
    [/^✓ @(.+) retiré du projet$/, '✓ @$1 removed from project'],
    [/^✓ @(.+) débanni$/, '✓ @$1 unbanned'],
    [/^@(.+) banni et sessions révoquées$/, '@$1 banned and sessions revoked'],
    [/^@(.+) est banni de LaTeXNC\.$/, '@$1 is banned from LaTeXNC.'],
    [/^✓ Connecté : @(.+)$/, '✓ Signed in: @$1'],
    [/^✓ Projet « (.+) » créé !$/, '✓ Project "$1" created!'],
    [/^✓ Projet renommé en « (.+) »$/, '✓ Project renamed to "$1"'],
    [/^✓ Renommé en « (.+) »$/, '✓ Renamed to "$1"'],
    [/^✓ (\d+) projet\(s\) supprimé\(s\)$/, '✓ $1 project(s) deleted'],
    [/^✓ (\d+) projet\(s\) retiré\(s\) de LaTeXNC$/, '✓ $1 project(s) removed from LaTeXNC'],
    [/^✓ (.+) supprimé$/, '✓ $1 deleted'],
    [/^✓ (\d+) fichier\(s\) importé\(s\)(.*)$/, '✓ $1 file(s) uploaded$2'],
    [/^✓ (.+)\.pdf téléchargé$/, '✓ $1.pdf downloaded'],
    [/^✓ « (.+)\.zip » téléchargé \((\d+) fichier\(s\)\)$/, '✓ "$1.zip" downloaded ($2 file(s))'],
    [/^Création de « (.+) » \((\d+) fichier\(s\)\)…$/, 'Creating "$1" ($2 file(s))…'],
    [/^Import de (\d+) fichier\(s\)\.\.\.$/, 'Uploading $1 file(s)...'],
    [/^Recherche du PDF de « (.+) »…$/, 'Looking for PDF of "$1"…'],
    [/^Compilation de « (.+) »…$/, 'Compiling "$1"…'],
    [/^Compilation de « (.+) » \((\d+)\/(\d+)\)…$/, 'Compiling "$1" ($2/$3)…'],
    [/^Préparation de « (.+)\.zip »…$/, 'Preparing "$1.zip"…'],
    [/^Extraction de (.+)…$/, 'Extracting $1…'],
    [/^Le dossier « (.+) » existe déjà\.$/, 'Folder "$1" already exists.'],
    [/^Le fichier « (.+) » existe déjà\.$/, 'File "$1" already exists.'],
    [/^Un élément « (.+) » existe déjà dans (.+)\.$/, 'An item "$1" already exists in $2.'],
    [/^Organisation définie : (.+)$/, 'Organization set: $1'],
    [/^Figure\(s\) manquante\(s\) : (.+) \(mode brouillon utilisé\)$/, 'Missing figure(s): $1 (draft mode used)'],
    [/^Envoi de (.+)…$/, 'Uploading $1…'],
    [/^✓ Image enregistrée dans (.+)$/, '✓ Image saved to $1'],
    [/^Conversion de « (.+) » en LaTeX…$/, 'Converting "$1" to LaTeX…'],
    [/^✓ Word converti en LaTeX \((\d+) fichier\(s\)\)$/, '✓ Word converted to LaTeX ($1 file(s))'],
    [/^✓ « (.+)\.docx » téléchargé$/, '✓ "$1.docx" downloaded'],
    [/^Ligne (\d+) : (.+)$/, 'Line $1: $2'],
    [/^Ligne (\d+)$/, 'Line $1'],
    [/^En attente \((\d+)\)$/, 'Pending ($1)'],
    [/^Traités \((\d+)\)$/, 'Resolved ($1)'],
    [/^Actifs \((\d+)\)$/, 'Active ($1)'],
    [/^Résolus \((\d+)\)$/, 'Resolved ($1)'],
    [/^Retour aux fichiers$/, 'Back to files'],
    [/^Quitter le mode Révision$/, 'Exit Review mode'],
    [/^Aller à cette ligne$/, 'Jump to this line'],
    [/^Réinitialiser avec la ligne actuelle$/, 'Reset to current line'],
    [/^Cliquez une ligne du code$/, 'Click any code line'],
    [/^(\d+) sélectionné\(s\)$/, '$1 selected'],
    [/^Supprimer \((\d+)\)$/, 'Delete ($1)'],
    [/^Tableau détecté \((\d+)×(\d+)\)$/, 'Table detected ($1×$2)'],
    [/^✓ (\d+) élément\(s\) supprimé\(s\)$/, '✓ $1 item(s) deleted'],
    [/^✓ (\d+) élément\(s\) déplacé\(s\)$/, '✓ $1 item(s) moved'],
    [/^Bannir @(.+) de LaTeXNC \?$/, 'Ban @$1 from LaTeXNC?'],
    [/^Nouveau nom pour « (.+) » :$/, 'New name for "$1":'],
    [/^Fichier « (.+) » trop volumineux \(> 25 Mo\)\.$/, 'File "$1" is too large (> 25 MB).'],
    [/^Archive \.zip refusée : trop de fichiers \((.+)\)\.$/, 'ZIP archive rejected: too many files ($1).'],
    [/^Archive \.zip refusée : fichier trop volumineux \((.+)\)\.$/, 'ZIP archive rejected: file too large ($1).'],
    [/^Archive \.zip suspecte refusée \((.+)\)\.$/, 'Suspicious ZIP archive rejected ($1).'],
    [/^(\d+) accolade\(s\) ouvrante\(s\) « \{ » non fermée\(s\) \(dernière ouverte ligne (\d+)\)\.$/, '$1 unclosed opening brace(s) "{" (last opened at line $2).'],
    [/^Environnement \\begin\{(.+)\} ouvert ligne (\d+) mais jamais fermé par \\end\{(.+)\}\.$/, 'Environment \\begin{$1} opened at line $2 is never closed by \\end{$3}.'],
    [/^\\end\{(.+)\} ne correspond pas à \\begin\{(.+)\} ouvert à la ligne (\d+)\.$/, '\\end{$1} does not match \\begin{$2} opened at line $3.'],
    [/^Erreur : (.+)$/, 'Error: $1'],
    [/^✓ (\d+) fichier\(s\) prêts \((\d+) \.tex\)$/, '✓ $1 file(s) ready ($2 .tex)'],
    [/^🗑 Supprimer la sélection \((\d+)\)$/, '🗑 Delete selection ($1)'],
    [/^(\d+) erreur\(s\) LaTeX$/, '$1 LaTeX error(s)'],
    [/^Échec de la compilation LaTeX \((\d+) erreurs?\)$/, 'LaTeX compilation failed ($1 error(s))'],
    [/^TeX Live en file \((\d+)s\)…$/, 'TeX Live queued ($1s)…'],
    [/^Compilation TeX Live \+ figures \((\d+)s\)…$/, 'Compiling TeX Live + figures ($1s)…'],
    [/^Compilation TeX Live \((\d+)s\)…$/, 'Compiling TeX Live ($1s)…'],
    [/^✓ Compilé en ([\d.]+)s$/, '✓ Compiled in $1s'],
    [/^Aperçu brouillon \(([\d.]+)s\)$/, 'Draft preview ($1s)'],
    [/^(\d+) mots · (\d+) p\.$/, '$1 words · $2 p.'],
    [/^(\d+) mots$/, '$1 words'],
    [/^Renommer « (.+) » en :$/, 'Rename "$1" to:'],
    [/^Supprimer définitivement « (.+) » \?$/, 'Permanently delete "$1"?'],
    [/^Envoi des médias (\d+)\/(\d+)…$/, 'Uploading assets $1/$2…'],
    [/^Limite GitHub — reprise auto dans (\d+) s(.*)$/, 'GitHub rate limit — auto-retrying in $1s$2'],
    [/^Chargement des fichiers (\d+)\/(\d+)…$/, 'Loading files $1/$2…'],
    [/^✓ (\d+) projets déplacés dans la corbeille$/, '✓ $1 projects moved to trash'],
    [/^✓ (\d+) projets restaurés$/, '✓ $1 projects restored'],
    [/^✓ (\d+) projets archivés$/, '✓ $1 projects archived'],
    [/^✓ (\d+) projets désarchivés$/, '✓ $1 projects unarchived'],
    [/^Préparation de l’archive \((\d+) projets\)…$/, 'Preparing archive ($1 projects)…'],
    [/^Préparation de l’archive \((\d+)\/(\d+)\)…$/, 'Preparing archive ($1/$2)…'],
    [/^✓ « latexnc-projects\.zip » téléchargé \((\d+) projets\)$/, '✓ "latexnc-projects.zip" downloaded ($1 projects)'],
    [/^Préparation de « (.+)\.zip » \((\d+)\/(\d+)\)…$/, 'Preparing "$1.zip" ($2/$3)…'],
    [/^Erreur ([^:]+) : (.+)$/, 'Error ($1): $2'],
  ];
  const ATTRS = ['title', 'placeholder', 'aria-label'];
  const saved = new Map();
  let on = false, obs = null, busy = false;
  const skipText = (el) => !el || el.closest('[translate="no"],.notranslate,textarea,pre,script,style,code,.code-highlight,.code-gutter');
  const skipAttr = (el) => !el || el.closest('pre,script,style,code,.code-highlight,.code-gutter');
  const tr = (s) => {
    const k = s.trim(); if (!k) return null;
    let r = EN[k];
    if (!r) for (const [re, rep] of PAT) if (re.test(k)) { r = k.replace(re, rep); break; }
    if (!r || r === k) return null;
    const out = s.replace(k, r);
    return out === s ? null : out;
  };
  function doText(n) {
    if (skipText(n.parentElement)) return;
    const o = tr(n.nodeValue);
    if (o && o !== n.nodeValue) {
      if (!saved.has(n)) saved.set(n, n.nodeValue);
      n.nodeValue = o;
    }
  }
  function doEl(el) {
    if (skipAttr(el)) return;
    for (const a of ATTRS) {
      const v = el.getAttribute && el.getAttribute(a); if (!v) continue;
      const r = tr(v);
      if (r && r !== v) {
        const m = saved.get(el) || {};
        if (!(a in m)) m[a] = v;
        saved.set(el, m);
        el.setAttribute(a, r);
      }
    }
  }
  function walk(root) {
    busy = true;
    try {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      let n = w.currentNode;
      while (n) { if (n.nodeType === 3) doText(n); else if (n.nodeType === 1) doEl(n); n = w.nextNode(); }
    } finally { if (obs) obs.takeRecords(); busy = false; }
  }
  function revert() {
    busy = true;
    for (const [k, v] of saved) {
      if (k.nodeType === 3) k.nodeValue = v;
      else for (const a in v) k.setAttribute(a, v[a]);
    }
    saved.clear(); if (obs) obs.takeRecords(); busy = false;
  }
  window.lncSetEn = (flag) => {
    if (flag === on) { if (on) walk(document.body); return; }
    on = !!flag;
    if (on) {
      walk(document.body);
      obs = new MutationObserver((muts) => {
        if (busy) return;
        busy = true;
        try {
          for (const m of muts) {
            if (m.type === 'characterData') doText(m.target);
            else if (m.type === 'attributes') doEl(m.target);
            else m.addedNodes.forEach((x) => { if (x.nodeType === 3) doText(x); else if (x.nodeType === 1) walk(x); });
          }
        } finally { obs.takeRecords(); busy = false; }
      });
      obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    } else { if (obs) obs.disconnect(); obs = null; revert(); }
  };
  try { if (localStorage.getItem('latexnc_ui_lang') === 'en') window.lncSetEn(true); } catch (_) {}
})();

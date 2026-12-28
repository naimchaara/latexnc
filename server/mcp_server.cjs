'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const { ProjectManager, TEMPLATES, safeResolveInProject, toPosixRel } = require('./projects.cjs');
const { LatexCompiler, computeWordCount } = require('./compiler.cjs');
const { CollabManager } = require('./collab.cjs');
const {
  computeLineDiff,
  SettingsStore,
  HistoryStore,
  CommentStore,
  searchProjectFiles,
  buildAutocompleteIndex,
} = require('./extras.cjs');
const { extractLatexMacros } = require('./math_preview.cjs');

const APP_URI = 'ui://latexnc/app.html';
const SERVER_INFO = { name: 'latexnc-studio', version: '2.0.0' };
const UI_HTML_PATH = process.env.LATEXNC_APP_HTML || path.join(__dirname, '..', 'ui', 'app.html');
const TOKENS_CSS_PATH = path.join(path.dirname(UI_HTML_PATH), 'tokens.css');

function parseArgs(argv) {
  let dataDir = path.join(__dirname, '..', 'data');
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--data-dir' && argv[i + 1]) dataDir = argv[++i];
    else if (argv[i].startsWith('--data-dir=')) dataDir = argv[i].slice('--data-dir='.length);
  }
  return { dataDir };
}

const { dataDir } = parseArgs(process.argv);
const pm = new ProjectManager(dataDir);
const compiler = new LatexCompiler();
const collab = new CollabManager(dataDir, path.join(__dirname, '..'));
const settingsStore = new SettingsStore(dataDir);
const historyStore = new HistoryStore(dataDir);
const commentStore = new CommentStore(dataDir);

const PANE_META = {
  ui: { resourceUri: APP_URI },
  'com.google.antigravity/ui': {
    entrypoints: [
      { type: 'aux_pane', title: 'LaTeXNC' },
      { type: 'global', title: 'LaTeXNC' },
    ],
  },
};

const APP_ONLY_META = { ui: { visibility: ['app'] } };

const TOOLS = [
  // ---- Model + App visible tools ----
  {
    name: 'open_latex_studio',
    title: 'LaTeXNC',
    description:
      'Open or update the LaTeXNC Overleaf-style LaTeX editor and live PDF preview in Antigravity. Supports BOTH local folders (projectPath) AND remote/conversation LaTeX content (files map or content + sourcePath) so the user can edit, preview with MiKTeX/TeX Live, and send back directly to the conversation.',
    inputSchema: {
      type: 'object',
      properties: {
        projectPath: { type: 'string' },
        projectId: { type: 'string' },
        files: { type: 'object', additionalProperties: { type: 'string' } },
        content: { type: 'string' },
        sourcePath: { type: 'string' },
        sourcePaths: { type: 'object', additionalProperties: { type: 'string' } },
        mainFile: { type: 'string' },
        activeFile: { type: 'string' },
        engine: { type: 'string', enum: ['pdflatex', 'xelatex', 'lualatex', 'latexmk', 'tectonic'] },
        name: { type: 'string' },
        compile: { type: 'boolean' },
      },
    },
    _meta: PANE_META,
  },
  {
    name: 'list_latex_projects',
    title: 'List LaTeX Projects',
    description: 'List all local, Chat, and shared collaboration LaTeX projects in LaTeXNC.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'create_latex_project',
    title: 'Create LaTeX Project',
    description: 'Create a new starter LaTeX project from a template (beamer_warsaw or ulb).',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        projectPath: { type: 'string' },
        template: { type: 'string', enum: ['beamer_warsaw', 'ulb'] },
        engine: { type: 'string', enum: ['pdflatex', 'xelatex', 'lualatex', 'latexmk', 'tectonic'] },
      },
      required: ['name'],
    },
  },
  {
    name: 'compile_latex_project',
    title: 'Compile LaTeX Project',
    description: 'Compile a LaTeX project, render preview pages, and return structured diagnostics.',
    inputSchema: {
      type: 'object',
      properties: {
        projectPath: { type: 'string' },
        projectId: { type: 'string' },
        mainFile: { type: 'string' },
        engine: { type: 'string', enum: ['pdflatex', 'xelatex', 'lualatex', 'latexmk', 'tectonic'] },
      },
    },
  },

  // ---- App-only tools ----
  { name: 'app_get_state', description: 'Get full LaTeXNC state.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, activeFile: { type: 'string' } } }, _meta: APP_ONLY_META },
  { name: 'app_select_project', description: 'Switch active project.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' } }, required: ['projectId'] }, _meta: APP_ONLY_META },
  { name: 'app_open_local_project', description: 'Register local folder.', inputSchema: { type: 'object', properties: { projectPath: { type: 'string' }, name: { type: 'string' }, mainFile: { type: 'string' }, engine: { type: 'string' } }, required: ['projectPath'] }, _meta: APP_ONLY_META },
  { name: 'app_create_template_project', description: 'Create project from template.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, projectPath: { type: 'string' }, template: { type: 'string' }, engine: { type: 'string' } }, required: ['name'] }, _meta: APP_ONLY_META },
  { name: 'app_create_remote_draft', description: 'Create/update remote draft.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, mainFile: { type: 'string' }, sourcePath: { type: 'string' }, content: { type: 'string' }, engine: { type: 'string' } }, required: ['content'] }, _meta: APP_ONLY_META },
  { name: 'app_import_project_files', description: 'Create a project from dragged/dropped files, folders, or a ZIP archive.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, mode: { type: 'string' }, files: { type: 'array', items: { type: 'object' } }, zipBase64: { type: 'string' }, engine: { type: 'string' } } }, _meta: APP_ONLY_META },
  { name: 'app_extract_zip_into_project', description: 'Extract a ZIP archive (images, .tex, .bib, .cls, folders) directly into an open project and recompile.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, zipBase64: { type: 'string' }, autoCompile: { type: 'boolean' } }, required: ['projectId', 'zipBase64'] }, _meta: APP_ONLY_META },
  { name: 'app_pick_local_folder', description: 'Open native OS folder picker dialog and return selected folder path.', inputSchema: { type: 'object', properties: {} }, _meta: APP_ONLY_META },
  { name: 'app_prepare_agent_sync', description: 'Collect modified files for agent sync.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, activeFile: { type: 'string' } }, required: ['projectId'] }, _meta: APP_ONLY_META },
  { name: 'app_collab_status', description: 'Get GitHub collaboration status.', inputSchema: { type: 'object', properties: { refreshRole: { type: 'boolean' } } }, _meta: APP_ONLY_META },
  { name: 'app_collab_save_config', description: 'Save collaboration org and OAuth Client ID.', inputSchema: { type: 'object', properties: { clientId: { type: 'string' }, org: { type: 'string' }, hubRepo: { type: 'string' }, oauthProxyUrl: { type: 'string' } }, required: ['clientId', 'org'] }, _meta: APP_ONLY_META },
  { name: 'app_collab_login_start', description: 'Start GitHub Device Flow login.', inputSchema: { type: 'object', properties: {} }, _meta: APP_ONLY_META },
  { name: 'app_collab_login_poll', description: 'Poll GitHub Device Flow login.', inputSchema: { type: 'object', properties: {} }, _meta: APP_ONLY_META },
  { name: 'app_collab_logout', description: 'Log out from GitHub collaboration.', inputSchema: { type: 'object', properties: {} }, _meta: APP_ONLY_META },
  { name: 'app_collab_setup_hub', description: 'Create or update GitHub Pages collaboration hub site.', inputSchema: { type: 'object', properties: {} }, _meta: APP_ONLY_META },
  { name: 'app_collab_deploy_worker', description: 'Deploy LaTeXNC V5 site and Cloudflare Worker via Wrangler.', inputSchema: { type: 'object', properties: {} }, _meta: APP_ONLY_META },
  { name: 'app_collab_list_repos', description: 'List authorized shared LaTeXNC repositories.', inputSchema: { type: 'object', properties: {} }, _meta: APP_ONLY_META },
  { name: 'app_collab_open_repo', description: 'Clone and open a shared LaTeXNC repository.', inputSchema: { type: 'object', properties: { repo: { type: 'string' } }, required: ['repo'] }, _meta: APP_ONLY_META },
  { name: 'app_collab_share_project', description: 'Publish current project as a private shared repository.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' } }, required: ['projectId'] }, _meta: APP_ONLY_META },
  { name: 'app_collab_sync', description: 'Synchronize a shared project with GitHub.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, message: { type: 'string' } }, required: ['projectId'] }, _meta: APP_ONLY_META },
  { name: 'app_collab_resolve_conflict', description: 'Resolve a sync conflict on a file.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, path: { type: 'string' }, choice: { type: 'string', enum: ['mine', 'theirs'] } }, required: ['projectId', 'path', 'choice'] }, _meta: APP_ONLY_META },
  { name: 'app_collab_commits', description: 'List commit history for a shared project.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' } }, required: ['projectId'] }, _meta: APP_ONLY_META },
  { name: 'app_collab_commit_diff', description: 'Diff a team commit against current local file.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, sha: { type: 'string' }, file: { type: 'string' } }, required: ['projectId', 'sha'] }, _meta: APP_ONLY_META },
  { name: 'app_collab_restore_commit', description: 'Restore a shared project to a previous commit (non-destructive).', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, sha: { type: 'string' } }, required: ['projectId', 'sha'] }, _meta: APP_ONLY_META },
  { name: 'app_collab_requests', description: 'List open access request issues.', inputSchema: { type: 'object', properties: {} }, _meta: APP_ONLY_META },
  { name: 'app_collab_grant', description: 'Grant access to repos for a requester.', inputSchema: { type: 'object', properties: { login: { type: 'string' }, grants: { type: 'array', items: { type: 'object' } }, issueNumber: { type: 'integer' } }, required: ['login', 'grants'] }, _meta: APP_ONLY_META },
  { name: 'app_collab_deny', description: 'Deny an access request issue.', inputSchema: { type: 'object', properties: { issueNumber: { type: 'integer' } }, required: ['issueNumber'] }, _meta: APP_ONLY_META },
  { name: 'app_collab_list_access', description: 'List collaborators and pending invitations on a repo.', inputSchema: { type: 'object', properties: { repo: { type: 'string' } }, required: ['repo'] }, _meta: APP_ONLY_META },
  { name: 'app_collab_set_permission', description: 'Update collaborator permission (pull/push).', inputSchema: { type: 'object', properties: { repo: { type: 'string' }, login: { type: 'string' }, permission: { type: 'string', enum: ['pull', 'push'] }, invitationId: { type: 'integer' } }, required: ['repo', 'login', 'permission'] }, _meta: APP_ONLY_META },
  { name: 'app_collab_revoke', description: 'Revoke collaborator access or invitation.', inputSchema: { type: 'object', properties: { repo: { type: 'string' }, login: { type: 'string' }, invitationId: { type: 'integer' } }, required: ['repo', 'login'] }, _meta: APP_ONLY_META },
  { name: 'app_collab_add_direct', description: 'Add a collaborator directly by GitHub login.', inputSchema: { type: 'object', properties: { repo: { type: 'string' }, login: { type: 'string' }, permission: { type: 'string', enum: ['pull', 'push'] } }, required: ['repo', 'login', 'permission'] }, _meta: APP_ONLY_META },
  { name: 'app_open_url', description: 'Open an allowed GitHub URL in default browser.', inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] }, _meta: APP_ONLY_META },
  { name: 'app_update_project', description: 'Update project metadata.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, name: { type: 'string' }, mainFile: { type: 'string' }, engine: { type: 'string' }, sourcePath: { type: 'string' } }, required: ['projectId'] }, _meta: APP_ONLY_META },
  { name: 'app_copy_project', description: 'Duplicate active project.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, newName: { type: 'string' } }, required: ['projectId'] }, _meta: APP_ONLY_META },
  { name: 'app_remove_project', description: 'Unregister or delete project.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, deleteFiles: { type: 'boolean' } }, required: ['projectId'] }, _meta: APP_ONLY_META },
  { name: 'app_bulk_remove_projects', description: 'Remove or delete multiple projects at once.', inputSchema: { type: 'object', properties: { projectIds: { type: 'array', items: { type: 'string' } }, deleteFiles: { type: 'boolean' } }, required: ['projectIds'] }, _meta: APP_ONLY_META },
  { name: 'app_read_file', description: 'Read file.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, filePath: { type: 'string' } }, required: ['projectId', 'filePath'] }, _meta: APP_ONLY_META },
  { name: 'app_write_file', description: 'Write/upload file.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, filePath: { type: 'string' }, content: { type: 'string' }, isBase64: { type: 'boolean' } }, required: ['projectId', 'filePath', 'content'] }, _meta: APP_ONLY_META },
  { name: 'app_create_folder', description: 'Create folder.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, folderPath: { type: 'string' } }, required: ['projectId', 'folderPath'] }, _meta: APP_ONLY_META },
  { name: 'app_rename_path', description: 'Rename/move path.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, oldPath: { type: 'string' }, newPath: { type: 'string' } }, required: ['projectId', 'oldPath', 'newPath'] }, _meta: APP_ONLY_META },
  { name: 'app_move_paths', description: 'Move files/folders into target folder.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, sources: { type: 'array', items: { type: 'string' } }, targetFolder: { type: 'string' } }, required: ['projectId', 'sources'] }, _meta: APP_ONLY_META },
  { name: 'app_delete_path', description: 'Delete path.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, targetPath: { type: 'string' } }, required: ['projectId', 'targetPath'] }, _meta: APP_ONLY_META },
  { name: 'app_delete_paths', description: 'Delete multiple files/folders recursively.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, paths: { type: 'array', items: { type: 'string' } } }, required: ['projectId', 'paths'] }, _meta: APP_ONLY_META },
  { name: 'app_download_paths', description: 'Download single file or multi/folder ZIP.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, paths: { type: 'array', items: { type: 'string' } } }, required: ['projectId', 'paths'] }, _meta: APP_ONLY_META },
  { name: 'app_compile', description: 'Compile project.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, mainFile: { type: 'string' }, engine: { type: 'string' }, draftMode: { type: 'boolean' }, haltOnError: { type: 'boolean' }, fromScratch: { type: 'boolean' } } }, _meta: APP_ONLY_META },
  { name: 'app_stop_compile', description: 'Stop running compilation.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' } }, required: ['projectId'] }, _meta: APP_ONLY_META },
  { name: 'app_clear_cache', description: 'Clear build cache.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' } }, required: ['projectId'] }, _meta: APP_ONLY_META },
  { name: 'app_get_page', description: 'Get rendered PNG page.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, page: { type: 'integer' } }, required: ['projectId', 'page'] }, _meta: APP_ONLY_META },
  { name: 'app_synctex_inverse', description: 'PDF -> source SyncTeX.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, page: { type: 'integer' }, xPt: { type: 'number' }, yPt: { type: 'number' }, buildId: { type: 'string' }, dirty: { type: 'boolean' }, currentFile: { type: 'string' }, currentText: { type: 'string' } }, required: ['projectId', 'page', 'xPt', 'yPt'] }, _meta: APP_ONLY_META },
  { name: 'app_synctex_forward', description: 'Source -> PDF SyncTeX.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, filePath: { type: 'string' }, line: { type: 'integer' }, column: { type: 'integer' }, buildId: { type: 'string' } }, required: ['projectId', 'filePath', 'line'] }, _meta: APP_ONLY_META },
  { name: 'app_get_mathjax_bundle', description: 'Lazy-load self-hosted MathJax 3 SVG bundle.', inputSchema: { type: 'object', properties: {} }, _meta: APP_ONLY_META },
  { name: 'app_get_project_macros', description: 'Extract custom LaTeX macros from project preamble and included files.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, extraSource: { type: 'string' } }, required: ['projectId'] }, _meta: APP_ONLY_META },
  { name: 'app_download_pdf', description: 'Open native Save As dialog to save compiled PDF.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' } }, required: ['projectId'] }, _meta: APP_ONLY_META },
  { name: 'app_open_pdf', description: 'Open or reveal PDF on OS.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, filePath: { type: 'string' }, reveal: { type: 'boolean' } }, required: ['projectId'] }, _meta: APP_ONLY_META },
  { name: 'app_export_zip', description: 'Export project sources as ZIP via Save As dialog.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' } }, required: ['projectId'] }, _meta: APP_ONLY_META },
  { name: 'app_download_output_file', description: 'Download a build output file (.log, .aux, .bbl, .synctex.gz) via Save As dialog.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, fileName: { type: 'string' } }, required: ['projectId', 'fileName'] }, _meta: APP_ONLY_META },
  { name: 'app_search_project', description: 'Search across all project files.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, query: { type: 'string' }, regex: { type: 'boolean' }, caseSensitive: { type: 'boolean' }, wholeWord: { type: 'boolean' } }, required: ['projectId', 'query'] }, _meta: APP_ONLY_META },
  { name: 'app_word_count', description: 'Compute LaTeX word & element counts.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' } }, required: ['projectId'] }, _meta: APP_ONLY_META },
  { name: 'app_get_autocomplete', description: 'Get labels, citations, images, and tex paths.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' } }, required: ['projectId'] }, _meta: APP_ONLY_META },
  { name: 'app_history_list', description: 'List project version history.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' } }, required: ['projectId'] }, _meta: APP_ONLY_META },
  { name: 'app_history_diff', description: 'Get colored diff for a version.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, versionId: { type: 'string' }, file: { type: 'string' } }, required: ['projectId', 'versionId'] }, _meta: APP_ONLY_META },
  { name: 'app_history_label', description: 'Label/name a history version.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, versionId: { type: 'string' }, label: { type: 'string' } }, required: ['projectId', 'versionId', 'label'] }, _meta: APP_ONLY_META },
  { name: 'app_history_restore', description: 'Restore project files from a history version.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, versionId: { type: 'string' } }, required: ['projectId', 'versionId'] }, _meta: APP_ONLY_META },
  { name: 'app_comments_list', description: 'List review comments.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' } }, required: ['projectId'] }, _meta: APP_ONLY_META },
  { name: 'app_comments_add', description: 'Add anchored review comment.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, file: { type: 'string' }, line: { type: 'integer' }, quote: { type: 'string' }, text: { type: 'string' } }, required: ['projectId', 'text'] }, _meta: APP_ONLY_META },
  { name: 'app_comments_reply', description: 'Reply to comment.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, commentId: { type: 'string' }, text: { type: 'string' } }, required: ['projectId', 'commentId', 'text'] }, _meta: APP_ONLY_META },
  { name: 'app_comments_toggle', description: 'Resolve/unresolve comment.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, commentId: { type: 'string' } }, required: ['projectId', 'commentId'] }, _meta: APP_ONLY_META },
  { name: 'app_comments_delete', description: 'Delete comment.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, commentId: { type: 'string' } }, required: ['projectId', 'commentId'] }, _meta: APP_ONLY_META },
  { name: 'app_save_settings', description: 'Persist user editor & UI settings.', inputSchema: { type: 'object', properties: { settings: { type: 'object' } }, required: ['settings'] }, _meta: APP_ONLY_META },
];

function openOrRevealFile(filePath, reveal) {
  try {
    const abs = path.resolve(String(filePath || ''));
    if (process.platform === 'win32') {
      // Use explorer.exe directly (never cmd.exe /c start, which interprets &, |, %VAR% shell metacharacters)
      spawn('explorer.exe', reveal ? [`/select,${abs}`] : [abs], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', reveal ? ['-R', abs] : [abs], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [reveal ? path.dirname(abs) : abs], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch (_) {}
}

/**
 * Opens a REAL native OS Save File dialog (Windows Explorer SaveFileDialog)
 * so the user chooses exactly which folder & filename to save to.
 * All dynamic strings are passed strictly via environment variables (zero PowerShell code interpolation).
 */
function promptNativeSaveDialog(defaultFileName, filterStr, title = 'Enregistrer sous...') {
  const downloadsDir = path.join(os.homedir(), 'Downloads');
  fs.mkdirSync(downloadsDir, { recursive: true });

  if (process.platform !== 'win32') {
    return Promise.resolve({ chosenPath: path.join(downloadsDir, defaultFileName), cancelled: false, fallback: true });
  }

  return new Promise((resolve) => {
    const psScript = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '[System.Windows.Forms.Application]::EnableVisualStyles()',
      '$owner = New-Object System.Windows.Forms.Form',
      '$owner.TopMost = $true',
      '$owner.ShowInTaskbar = $false',
      '$owner.WindowState = [System.Windows.Forms.FormWindowState]::Minimized',
      '$dlg = New-Object System.Windows.Forms.SaveFileDialog',
      '$dlg.Title = $env:LNC_PS_TITLE',
      '$dlg.InitialDirectory = $env:LNC_PS_DIR',
      '$dlg.FileName = $env:LNC_PS_FILE',
      '$dlg.Filter = $env:LNC_PS_FILTER',
      '$dlg.OverwritePrompt = $true',
      '$dlg.RestoreDirectory = $true',
      '$res = $dlg.ShowDialog($owner)',
      '$owner.Dispose()',
      'if ($res -eq [System.Windows.Forms.DialogResult]::OK) {',
      '  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      '  Write-Output $dlg.FileName',
      '}',
    ].join('; ');

    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', psScript], {
      windowsHide: true,
      env: {
        ...process.env,
        LNC_PS_TITLE: String(title || 'Enregistrer sous...'),
        LNC_PS_DIR: String(downloadsDir),
        LNC_PS_FILE: String(defaultFileName || 'document'),
        LNC_PS_FILTER: String(filterStr || 'All files (*.*)|*.*'),
      },
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.on('error', () => {
      resolve({ chosenPath: path.join(downloadsDir, defaultFileName), cancelled: false, fallback: true });
    });
    child.on('close', () => {
      const trimmed = out.trim();
      if (trimmed) resolve({ chosenPath: trimmed, cancelled: false, fallback: false });
      else resolve({ chosenPath: null, cancelled: true, fallback: false });
    });
  });
}

function promptNativeFolderDialog(title = 'Choisir un dossier de projet LaTeX') {
  if (process.platform !== 'win32') return Promise.resolve({ folderPath: null, cancelled: true });
  return new Promise((resolve) => {
    const psScript = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '[System.Windows.Forms.Application]::EnableVisualStyles()',
      '$owner = New-Object System.Windows.Forms.Form',
      '$owner.TopMost = $true',
      '$owner.ShowInTaskbar = $false',
      '$owner.WindowState = [System.Windows.Forms.FormWindowState]::Minimized',
      '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
      '$dlg.Description = $env:LNC_PS_TITLE',
      '$dlg.ShowNewFolderButton = $true',
      '$res = $dlg.ShowDialog($owner)',
      '$owner.Dispose()',
      'if ($res -eq [System.Windows.Forms.DialogResult]::OK) {',
      '  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      '  Write-Output $dlg.SelectedPath',
      '}',
    ].join('; ');

    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', psScript], {
      windowsHide: true,
      env: { ...process.env, LNC_PS_TITLE: String(title || 'Choisir un dossier de projet LaTeX') },
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.on('error', () => resolve({ folderPath: null, cancelled: true }));
    child.on('close', () => {
      const trimmed = out.trim();
      resolve(trimmed ? { folderPath: trimmed, cancelled: false } : { folderPath: null, cancelled: true });
    });
  });
}

function extractZipToDir(zipBase64, targetDir) {
  return new Promise((resolve, reject) => {
    const zipBuf = Buffer.from(String(zipBase64 || ''), 'base64');
    if (zipBuf.length > 80 * 1024 * 1024) {
      return reject(new Error('Archive ZIP trop volumineuse (> 80 Mo).'));
    }
    const tmpZip = path.join(os.tmpdir(), `latexnc_imp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.zip`);
    fs.writeFileSync(tmpZip, zipBuf);
    fs.mkdirSync(targetDir, { recursive: true });
    const cleanup = () => { try { fs.unlinkSync(tmpZip); } catch (_) {} };

    if (process.platform === 'win32') {
      const ps = [
        "$ProgressPreference = 'SilentlyContinue'",
        'Add-Type -AssemblyName System.IO.Compression',
        'Add-Type -AssemblyName System.IO.Compression.FileSystem',
        '$destRoot = [System.IO.Path]::GetFullPath($env:LNC_PS_DEST)',
        'if (-not $destRoot.EndsWith([System.IO.Path]::DirectorySeparatorChar)) { $destRoot += [System.IO.Path]::DirectorySeparatorChar }',
        '$zip = [System.IO.Compression.ZipFile]::Open($env:LNC_PS_ZIP, [System.IO.Compression.ZipArchiveMode]::Read, [System.Text.Encoding]::UTF8)',
        'try {',
        '  $count = 0; $totalBytes = [int64]0',
        '  foreach ($entry in $zip.Entries) {',
        '    $count++; if ($count -gt 600) { throw "Archive ZIP contient trop de fichiers (> 600)." }',
        "    $rel = ($entry.FullName -replace '\\\\', '/').TrimStart('/')",
        '    if ([string]::IsNullOrWhiteSpace($rel)) { continue }',
        "    if ($rel.StartsWith('__MACOSX/') -or $rel -eq '__MACOSX') { continue }",
        "    $relLow = $rel.ToLowerInvariant()",
        "    if ($relLow -eq '.github' -or $relLow.StartsWith('.github/') -or $relLow -eq '.latexnc-rt-key.json' -or $relLow -eq 'wrangler.toml' -or $relLow.StartsWith('worker/src/') -or $relLow.EndsWith('/_headers') -or $relLow -eq '_headers' -or $relLow -eq '_redirects') { continue }",
        "    if ($rel.Split('/') -contains '..') { continue }",
        "    $base = [System.IO.Path]::GetFileName($rel)",
        "    if ($base -eq '.DS_Store' -or $base -eq 'Thumbs.db' -or $base.StartsWith('._')) { continue }",
        "    if ($rel.EndsWith('/')) { continue }",
        '    $totalBytes += [int64]$entry.Length; if ($totalBytes -gt 157286400) { throw "Archive ZIP dépasse 150 Mo décompressés." }',
        "    $destPath = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($destRoot, ($rel -replace '/', [System.IO.Path]::DirectorySeparatorChar)))",
        '    if (-not $destPath.StartsWith($destRoot, [System.StringComparison]::OrdinalIgnoreCase)) { continue }',
        '    $parentDir = [System.IO.Path]::GetDirectoryName($destPath)',
        '    if ($parentDir -and -not (Test-Path -LiteralPath $parentDir)) { New-Item -ItemType Directory -Path $parentDir -Force | Out-Null }',
        '    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $destPath, $true)',
        '  }',
        '} finally {',
        '  $zip.Dispose()',
        '}',
      ].join('; ');
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
        windowsHide: true,
        env: { ...process.env, LNC_PS_DEST: path.resolve(targetDir), LNC_PS_ZIP: tmpZip },
      });
      let errOut = '';
      child.stderr.on('data', (d) => { errOut += d.toString('utf8'); });
      child.on('close', (code) => {
        cleanup();
        if (code === 0) resolve();
        else reject(new Error(errOut.trim() || 'Impossible de décompresser l’archive ZIP.'));
      });
    } else {
      // Inspect ZIP entries first on POSIX to block Zip-Slip (../, absolute paths, .github/) and Zip-bombs
      const pyScript = [
        'import os, sys, zipfile',
        'dest = os.path.realpath(sys.argv[2])',
        'with zipfile.ZipFile(sys.argv[1], "r") as zf:',
        '  infos = zf.infolist()',
        '  if len(infos) > 600: raise ValueError("Too many ZIP entries")',
        '  total = 0',
        '  for info in infos:',
        '    if (info.external_attr >> 16) & 0o120000 == 0o120000: continue',
        '    rel = info.filename.replace("\\\\", "/").lstrip("/")',
        '    low = rel.lower()',
        '    if not rel or rel.endswith("/") or rel.startswith("__MACOSX/") or low == ".github" or low.startswith(".github/") or low == ".latexnc-rt-key.json" or low == "wrangler.toml" or low.startswith("worker/src/") or low in ("_headers", "_redirects") or low.endswith("/_headers"): continue',
        '    if ".." in rel.split("/"): continue',
        '    outp = os.path.realpath(os.path.join(dest, rel))',
        '    if not outp.startswith(dest + os.sep): continue',
        '    os.makedirs(os.path.dirname(outp), exist_ok=True)',
        '    with zf.open(info, "r") as src, open(outp, "wb") as dst:',
        '      while True:',
        '        chunk = src.read(65536)',
        '        if not chunk: break',
        '        total += len(chunk)',
        '        if total > 157286400: raise ValueError("ZIP exceeds 150MB uncompressed limit")',
        '        dst.write(chunk)',
      ].join('\n');
      const child = spawn('python3', ['-c', pyScript, tmpZip, targetDir]);
      let errOut = '';
      child.stderr.on('data', (d) => { errOut += d.toString('utf8'); });
      child.on('close', (code) => {
        cleanup();
        if (code === 0) resolve();
        else reject(new Error(errOut.trim() || 'Impossible de décompresser l’archive ZIP.'));
      });
    }
  });
}

function mergeDirInto(srcDir, dstDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === '__MACOSX' || entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue;
    const s = path.join(srcDir, entry.name);
    const d = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      mergeDirInto(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

function unwrapSingleNestedDir(targetDir) {
  for (let depth = 0; depth < 3; depth++) {
    const entries = fs.readdirSync(targetDir, { withFileTypes: true }).filter(
      (e) => !e.name.startsWith('.') && e.name !== '__MACOSX' && e.name !== 'Thumbs.db'
    );
    if (entries.length !== 1 || !entries[0].isDirectory()) break;
    const inner = path.join(targetDir, entries[0].name);
    const tmpName = path.join(targetDir, `__latexnc_unwrap_${Date.now()}_${depth}`);
    fs.renameSync(inner, tmpName);
    mergeDirInto(tmpName, targetDir);
    fs.rmSync(tmpName, { recursive: true, force: true });
  }
}

function createProjectZip(projectRoot, filesList, destZipPath) {
  return new Promise((resolve, reject) => {
    const stageDir = path.join(os.tmpdir(), `latexnc_zip_${Date.now()}`);
    fs.mkdirSync(stageDir, { recursive: true });
    try {
      for (const f of filesList) {
        if (f.isDir) {
          fs.mkdirSync(safeResolveInProject(stageDir, f.path), { recursive: true });
        } else {
          const src = safeResolveInProject(projectRoot, f.path);
          const dst = safeResolveInProject(stageDir, f.path);
          fs.mkdirSync(path.dirname(dst), { recursive: true });
          fs.copyFileSync(src, dst);
        }
      }
    } catch (err) {
      fs.rmSync(stageDir, { recursive: true, force: true });
      return reject(err);
    }

    if (fs.existsSync(destZipPath)) {
      try { fs.unlinkSync(destZipPath); } catch (_) {}
    }

    if (process.platform === 'win32') {
      const ps = "$ProgressPreference = 'SilentlyContinue'; Add-Type -AssemblyName System.IO.Compression.FileSystem; if (Test-Path -LiteralPath $env:LNC_PS_DEST) { Remove-Item -Force -LiteralPath $env:LNC_PS_DEST }; [System.IO.Compression.ZipFile]::CreateFromDirectory($env:LNC_PS_SRC, $env:LNC_PS_DEST)";
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
        windowsHide: true,
        env: { ...process.env, LNC_PS_SRC: stageDir, LNC_PS_DEST: destZipPath },
      });
      let errOut = '';
      child.stderr.on('data', (d) => { errOut += d.toString('utf8'); });
      child.on('close', (code) => {
        fs.rmSync(stageDir, { recursive: true, force: true });
        if (code === 0 && fs.existsSync(destZipPath)) resolve(destZipPath);
        else reject(new Error(errOut || 'Échec de création du ZIP'));
      });
    } else {
      const child = spawn('zip', ['-rq', destZipPath, '.'], { cwd: stageDir });
      child.on('close', (code) => {
        fs.rmSync(stageDir, { recursive: true, force: true });
        if (code === 0 && fs.existsSync(destZipPath)) resolve(destZipPath);
        else reject(new Error('Échec de création du ZIP (vérifiez que zip est installé).'));
      });
    }
  });
}

function sanitizeProject(proj) {
  if (!proj) return null;
  return {
    id: proj.id,
    name: proj.name,
    path: proj.path,
    type: proj.type === 'github' ? 'local' : (proj.type || 'local'),
    engine: proj.engine || 'pdflatex',
    mainFile: proj.mainFile || 'main.tex',
    readOnly: Boolean(proj.readOnly),
    exists: fs.existsSync(proj.path),
    fileUri: fs.existsSync(proj.path) ? pathToFileURL(proj.path).href : null,
    sourcePath: proj.remoteSession ? proj.remoteSession.sourcePath : undefined,
    sourcePaths: proj.remoteSession ? proj.remoteSession.sourcePaths : undefined,
    shared: proj.type === 'shared' && proj.remote
      ? {
          org: proj.remote.org,
          repo: proj.remote.repo,
          canWrite: Boolean(proj.remote.canWrite),
          headSha: proj.remote.headSha || '',
        }
      : undefined,
  };
}

function buildStatePayload(projectId, requestedActiveFile) {
  const projects = pm.listProjects();
  const proj = pm.getProject(projectId);
  const settings = settingsStore.get();
  const collabStatus = collab.getStatus();
  if (!proj) {
    return {
      projects,
      activeProject: null,
      files: [],
      activeFile: null,
      compile: null,
      settings,
      collab: collabStatus,
      autocomplete: { labels: [], citations: [], images: [], texFiles: [] },
      comments: [],
      templates: Object.entries(TEMPLATES).map(([id, t]) => ({ id, name: t.name })),
    };
  }

  const files = pm.listFilesInDir(proj.path, 500, proj.mainFile);
  let targetFile = requestedActiveFile ? toPosixRel(requestedActiveFile) : proj.mainFile;
  if (!files.some((f) => !f.isDir && f.path === targetFile)) {
    const firstTex = files.find((f) => !f.isDir && f.path.toLowerCase().endsWith('.tex'));
    const firstText = files.find((f) => !f.isDir && f.isText);
    targetFile = firstTex ? firstTex.path : firstText ? firstText.path : null;
  }

  let activeFileData = null;
  if (targetFile) {
    try {
      const read = pm.readFile(proj.id, targetFile);
      activeFileData = !read.isImage && read.content && read.content.length > 250000
        ? { ...read, content: read.content.slice(0, 250000), truncated: true }
        : read;
    } catch (_) {
      activeFileData = null;
    }
  }

  let compileInfo = compiler.getLastResult(proj.id);
  if (!compileInfo) {
    const existingPages = compiler.getRenderedPagesMeta(proj.path);
    const buildPdf = compiler.getBuildPdfPath(proj.path, proj.mainFile);
    const rootPdf = compiler.getRootPdfPath(proj.path, proj.mainFile);
    const pdfPath = fs.existsSync(buildPdf) ? buildPdf : fs.existsSync(rootPdf) ? rootPdf : null;
    compileInfo = {
      ok: existingPages.length > 0,
      hasPdf: Boolean(pdfPath),
      engine: proj.engine || 'pdflatex',
      mainFile: proj.mainFile,
      durationMs: 0,
      errors: [],
      warnings: [],
      info: [],
      pageCount: existingPages.length,
      pages: existingPages,
      outputFiles: compiler.listOutputFiles(proj.path).map((f) => ({ name: f.name, size: f.size })),
      pdfPath,
      pdfUri: pdfPath ? pathToFileURL(pdfPath).href : null,
      logTail: '',
      timestamp: 0,
    };
  } else {
    compileInfo = {
      ...compileInfo,
      pdfUri: compileInfo.pdfPath && fs.existsSync(compileInfo.pdfPath) ? pathToFileURL(compileInfo.pdfPath).href : null,
    };
  }

  return {
    projects,
    activeProject: sanitizeProject(proj),
    files,
    activeFile: activeFileData,
    compile: compileInfo,
    settings,
    collab: collabStatus,
    autocomplete: buildAutocompleteIndex(proj.path, files),
    comments: commentStore.list(proj.id),
    templates: Object.entries(TEMPLATES).map(([id, t]) => ({ id, name: t.name })),
  };
}

function toolOk(text, structuredContent) {
  return { content: [{ type: 'text', text }], structuredContent };
}

function toolErr(message) {
  return { isError: true, content: [{ type: 'text', text: String(message) }], structuredContent: { error: String(message) } };
}

async function handleToolCall(name, args = {}) {
  try {
    switch (name) {
      case 'open_latex_studio': {
        let proj = null;
        const hasInlineContent = Boolean(
          (args.files && typeof args.files === 'object' && Object.keys(args.files).length > 0) ||
          typeof args.content === 'string'
        );

        if (hasInlineContent) {
          proj = pm.upsertRemoteSession({
            projectId: args.projectId, name: args.name, files: args.files, content: args.content,
            mainFile: args.mainFile, sourcePath: args.sourcePath, sourcePaths: args.sourcePaths, engine: args.engine,
          });
          const files = pm.listFilesInDir(proj.path, 500, proj.mainFile);
          historyStore.recordSnapshot(proj.id, proj.path, files, { reason: 'agent-import', label: 'Import agent' });
        } else if (args.projectPath) {
          proj = pm.registerLocalProject({ projectPath: args.projectPath, name: args.name, mainFile: args.mainFile, engine: args.engine });
        } else if (args.projectId) {
          proj = pm.setActiveProject(args.projectId);
          if (args.mainFile || args.engine || args.name || args.sourcePath) proj = pm.updateProjectSettings(proj.id, args);
        } else {
          proj = pm.getProject();
          if (proj && (args.mainFile || args.engine || args.name || args.sourcePath)) proj = pm.updateProjectSettings(proj.id, args);
        }

        const shouldCompile = args.compile !== undefined ? Boolean(args.compile) : hasInlineContent;
        if (proj && shouldCompile) await compiler.compile(proj);

        const state = buildStatePayload(proj ? proj.id : null, args.activeFile);
        const summary = proj
          ? `LaTeXNC ouvert sur "${proj.name}" (${proj.type === 'remote' ? 'session remote' : proj.path}), fichier principal : ${proj.mainFile}, moteur : ${proj.engine}${state.compile && state.compile.pageCount ? `, aperçu PDF : ${state.compile.pageCount} page(s)` : ''}.`
          : 'LaTeXNC ouvert.';
        return toolOk(summary, state);
      }

      case 'list_latex_projects': {
        const projects = pm.listProjects();
        const text = projects.length
          ? projects.map((p) => `- ${p.name} [${p.id}] (${p.type}) : ${p.sourcePath || p.path} (main: ${p.mainFile}, engine: ${p.engine})`).join('\n')
          : 'Aucun projet LaTeX enregistré dans LaTeXNC.';
        return toolOk(text, { projects, activeProjectId: pm.getActiveProjectId() });
      }

      case 'create_latex_project': {
        const proj = pm.createTemplateProject(args);
        const compileRes = await compiler.compile(proj);
        return toolOk(
          `Projet "${proj.name}" créé dans ${proj.path}. Compilation : ${compileRes.ok ? `OK (${compileRes.pageCount} p.)` : `${compileRes.errors.length} erreur(s)`}.`,
          { project: sanitizeProject(proj), compile: { ok: compileRes.ok, pageCount: compileRes.pageCount, errors: compileRes.errors } }
        );
      }

      case 'compile_latex_project': {
        let proj = args.projectPath
          ? pm.registerLocalProject({ projectPath: args.projectPath, mainFile: args.mainFile, engine: args.engine })
          : pm.getProject(args.projectId);
        if (!proj) return toolErr('Aucun projet actif.');
        if (!args.projectPath && (args.mainFile || args.engine)) proj = pm.updateProjectSettings(proj.id, args);
        const res = await compiler.compile(proj);
        const lines = [
          `Compilation (${res.engine}) de ${res.mainFile} : ${res.ok ? 'SUCCÈS' : 'ÉCHEC'} en ${res.durationMs} ms`,
          `PDF : ${res.pdfPath || 'non généré'} (${res.pageCount} page(s))`,
          `Erreurs : ${res.errors.length} | Avertissements : ${res.warnings.length}`,
        ];
        if (res.errors.length) {
          lines.push('', 'Erreurs :');
          for (const e of res.errors.slice(0, 15)) lines.push(`- ${e.file}${e.line ? `:${e.line}` : ''}: ${e.message}`);
        }
        return toolOk(lines.join('\n'), res);
      }

      // ---- App-only handlers ----
      case 'app_get_state':
        return toolOk('ok', buildStatePayload(args.projectId, args.activeFile));

      case 'app_select_project': {
        const proj = pm.setActiveProject(args.projectId);
        return toolOk('ok', buildStatePayload(proj.id));
      }

      case 'app_open_local_project': {
        const proj = pm.registerLocalProject(args);
        return toolOk('ok', buildStatePayload(proj.id));
      }

      case 'app_create_template_project': {
        const proj = pm.createTemplateProject(args);
        const files = pm.listFilesInDir(proj.path, 500, proj.mainFile);
        historyStore.recordSnapshot(proj.id, proj.path, files, { reason: 'create', label: 'Version initiale' });
        await compiler.compile(proj);
        return toolOk('ok', buildStatePayload(proj.id));
      }

      case 'app_create_remote_draft': {
        const proj = pm.upsertRemoteSession({
          name: args.name || 'Session Remote', mainFile: args.mainFile || 'main.tex',
          sourcePath: args.sourcePath || '', content: args.content, engine: args.engine || 'pdflatex',
        });
        const files = pm.listFilesInDir(proj.path, 500, proj.mainFile);
        historyStore.recordSnapshot(proj.id, proj.path, files, { reason: 'import', label: 'Import initial' });
        await compiler.compile(proj);
        return toolOk('ok', buildStatePayload(proj.id));
      }

      case 'app_import_project_files': {
        let proj;
        const extraFiles = Array.isArray(args.files) ? args.files : [];
        if (args.zipBase64) {
          proj = pm.createImportedProject({
            name: args.name || 'Projet ZIP',
            files: [],
            engine: args.engine || 'pdflatex',
            mode: args.mode === 'remote' ? 'remote' : 'local',
          });
          await extractZipToDir(args.zipBase64, proj.path);
          unwrapSingleNestedDir(proj.path);
          for (const f of extraFiles) {
            if (!f || !f.path) continue;
            pm.writeFile(proj.id, f.path, f.content, Boolean(f.isBase64));
          }
          const detectedMain = pm.detectMainFile(proj.path);
          const detectedEngine = args.engine || pm.detectEngine(proj.path, detectedMain);
          proj = pm.updateProjectSettings(proj.id, { mainFile: detectedMain, engine: detectedEngine });
        } else {
          if (!extraFiles.length) {
            return toolErr('Aucun fichier sélectionné ou déposé.');
          }
          proj = pm.createImportedProject({
            name: args.name || 'Projet Importé',
            files: extraFiles,
            engine: args.engine || 'pdflatex',
            mode: args.mode === 'remote' ? 'remote' : 'local',
          });
          const detectedEngine = args.engine || pm.detectEngine(proj.path, proj.mainFile);
          if (detectedEngine !== proj.engine) {
            proj = pm.updateProjectSettings(proj.id, { engine: detectedEngine });
          }
        }
        if (proj.type === 'remote') {
          pm.refreshRemoteBaselines(proj.id);
        }
        const files = pm.listFilesInDir(proj.path, 500, proj.mainFile);
        historyStore.recordSnapshot(proj.id, proj.path, files, { reason: 'import', label: args.zipBase64 ? 'Import archive ZIP' : 'Import fichiers' });
        await compiler.compile(proj);
        return toolOk('ok', buildStatePayload(proj.id));
      }

      case 'app_extract_zip_into_project': {
        let proj = pm.assertWritable(args.projectId);
        const stageDir = path.join(os.tmpdir(), `latexnc_zipmerge_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
        try {
          await extractZipToDir(args.zipBase64, stageDir);
          unwrapSingleNestedDir(stageDir);
          mergeDirInto(stageDir, proj.path);
        } finally {
          try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch (_) {}
        }
        const currentMainFull = proj.mainFile ? path.join(proj.path, proj.mainFile) : '';
        if (!currentMainFull || !fs.existsSync(currentMainFull)) {
          const detectedMain = pm.detectMainFile(proj.path);
          const detectedEngine = pm.detectEngine(proj.path, detectedMain);
          proj = pm.updateProjectSettings(proj.id, { mainFile: detectedMain, engine: detectedEngine });
        }
        const files = pm.listFilesInDir(proj.path, 500, proj.mainFile);
        historyStore.recordSnapshot(proj.id, proj.path, files, { reason: 'zip-import', label: 'Import ZIP' });
        if (args.autoCompile !== false) {
          await compiler.compile(proj);
        }
        return toolOk('ok', buildStatePayload(proj.id));
      }

      case 'app_pick_local_folder': {
        const res = await promptNativeFolderDialog('Choisir un dossier de projet LaTeX');
        return toolOk('ok', res);
      }

      case 'app_prepare_agent_sync':
        return toolOk('ok', pm.getFilesForAgentSync(args.projectId, args.activeFile));

      case 'app_collab_status': {
        if (args.refreshRole) await collab.refreshRole(true);
        return toolOk('ok', collab.getStatus());
      }

      case 'app_collab_save_config': {
        collab.saveConfig(args);
        if (collab.getStatus().loggedIn) await collab.refreshRole(true);
        return toolOk('ok', collab.getStatus());
      }

      case 'app_collab_login_start':
        return toolOk('ok', await collab.startLogin());

      case 'app_collab_login_poll':
        return toolOk('ok', await collab.pollLogin());

      case 'app_collab_logout':
        return toolOk('ok', collab.logout());

      case 'app_collab_setup_hub': {
        const role = await collab.refreshRole(true);
        if (role !== 'owner') return toolErr('Action réservée au propriétaire de l’organisation GitHub.');
        const zipPath = await collab.buildPluginZip();
        try {
          const res = await collab.setupHub(zipPath);
          return toolOk('ok', { ...res, collab: collab.getStatus() });
        } finally {
          try { if (zipPath && fs.existsSync(zipPath)) fs.unlinkSync(zipPath); } catch (_) {}
        }
      }

      case 'app_collab_deploy_worker': {
        const role = await collab.refreshRole(true);
        if (role !== 'owner') return toolErr('Action réservée au propriétaire de l’organisation GitHub.');
        const res = await collab.deployWorker();
        return toolOk('ok', { ...res, collab: collab.getStatus() });
      }

      case 'app_collab_list_repos': {
        const repos = await collab.listSharedRepos();
        return toolOk('ok', { repos, collab: collab.getStatus() });
      }

      case 'app_collab_open_repo': {
        const repos = await collab.listSharedRepos();
        const repoInfo = repos.find((r) => r.repo.toLowerCase() === String(args.repo || '').toLowerCase());
        if (!repoInfo) return toolErr(`Dépôt introuvable ou accès refusé : ${args.repo}`);
        const cfg = collab.getConfig();
        const owner = repoInfo.owner || cfg.org;
        const localDir = path.join(pm.sharedDir, `${owner}_${repoInfo.repo}`);
        const cloned = await collab.cloneInto(repoInfo.repo, localDir, owner);
        const proj = pm.addSharedProject({
          name: repoInfo.displayName || repoInfo.repo,
          org: owner,
          repo: repoInfo.repo,
          canWrite: repoInfo.canWrite,
          headSha: cloned.headSha,
          shas: cloned.shas,
          localDir,
        });
        const files = pm.listFilesInDir(proj.path, 500, proj.mainFile);
        historyStore.recordSnapshot(proj.id, proj.path, files, { reason: 'shared-open', label: 'Ouverture projet partagé' });
        await compiler.compile(proj);
        return toolOk('ok', buildStatePayload(proj.id));
      }

      case 'app_collab_share_project': {
        const role = await collab.refreshRole(true);
        if (role !== 'owner') return toolErr('Action réservée au propriétaire de l’organisation GitHub.');
        const proj = pm.getProject(args.projectId);
        if (!proj) return toolErr('Aucun projet actif.');
        const files = pm.listFilesInDir(proj.path, 500, proj.mainFile);
        const sharedInfo = await collab.shareProject(proj.path, proj.name, files);
        const cfg = collab.getConfig();
        pm.convertToShared(proj.id, {
          org: cfg.org,
          repo: sharedInfo.repo,
          headSha: sharedInfo.headSha,
          shas: sharedInfo.shas,
        });
        return toolOk('ok', { ...sharedInfo, state: buildStatePayload(proj.id) });
      }

      case 'app_collab_sync': {
        const proj = pm.getProject(args.projectId);
        if (!proj || proj.type !== 'shared' || !proj.remote) {
          return toolErr('Ce projet n’est pas un projet partagé.');
        }
        const sync = await collab.sync(proj, {
          message: args.message,
          listFilesFn: (p, max, mf) => pm.listFilesInDir(p, max, mf),
        });
        pm._saveState();
        if (sync.pulled > 0) {
          const files = pm.listFilesInDir(proj.path, 500, proj.mainFile);
          historyStore.recordSnapshot(proj.id, proj.path, files, { reason: 'sync-pull', label: 'Synchro équipe' });
        }
        return toolOk('ok', { sync, state: buildStatePayload(proj.id) });
      }

      case 'app_collab_resolve_conflict': {
        const proj = pm.getProject(args.projectId);
        if (!proj || proj.type !== 'shared' || !proj.remote) {
          return toolErr('Ce projet n’est pas un projet partagé.');
        }
        const resolved = await collab.resolveConflict(proj, args.path, args.choice);
        pm._saveState();
        return toolOk('ok', { ...resolved, state: buildStatePayload(proj.id) });
      }

      case 'app_collab_commits': {
        const proj = pm.getProject(args.projectId);
        if (!proj || proj.type !== 'shared' || !proj.remote) {
          return toolErr('Ce projet n’est pas un projet partagé.');
        }
        const commits = await collab.listCommits(proj.remote.repo);
        return toolOk('ok', { commits });
      }

      case 'app_collab_commit_diff': {
        const proj = pm.getProject(args.projectId);
        if (!proj || proj.type !== 'shared' || !proj.remote) {
          return toolErr('Ce projet n’est pas un projet partagé.');
        }
        const tree = await collab.fetchTree(proj.remote.repo, args.sha);
        const textExts = /\.(tex|bib|bst|cls|sty|dtx|ins|ltx|md|txt|json|yaml|yml|csv|tikz|pgf)$/i;
        const files = Object.keys(tree.shas).filter((f) => textExts.test(f)).sort();
        const chosen = args.file && files.includes(args.file)
          ? args.file
          : proj.mainFile && files.includes(proj.mainFile)
          ? proj.mainFile
          : files[0] || null;
        if (!chosen) return toolOk('ok', { file: null, files: [], ops: [] });
        const oldText = await collab.fileAtCommit(proj.remote.repo, args.sha, chosen);
        let currentText = '';
        try {
          const full = safeResolveInProject(proj.path, chosen);
          if (fs.existsSync(full)) currentText = fs.readFileSync(full, 'utf8');
        } catch (_) {}
        return toolOk('ok', {
          file: chosen,
          files,
          ops: computeLineDiff(oldText, currentText),
        });
      }

      case 'app_collab_restore_commit': {
        const proj = pm.assertWritable(args.projectId);
        if (proj.type !== 'shared' || !proj.remote || !proj.remote.canWrite) {
          return toolErr('Restauration impossible sur ce projet.');
        }
        const status = collab.getStatus();
        await collab.restoreCommit(proj.remote.repo, args.sha, status.login);
        const sync = await collab.sync(proj, {
          listFilesFn: (p, max, mf) => pm.listFilesInDir(p, max, mf),
        });
        pm._saveState();
        const files = pm.listFilesInDir(proj.path, 500, proj.mainFile);
        historyStore.recordSnapshot(proj.id, proj.path, files, { reason: 'restore-commit', label: 'Restauration équipe' });
        await compiler.compile(proj);
        return toolOk('ok', { sync, state: buildStatePayload(proj.id) });
      }

      case 'app_collab_requests':
        return toolOk('ok', { requests: await collab.listRequests() });

      case 'app_collab_grant':
        return toolOk('ok', await collab.grant(args.login, args.grants || [], args.issueNumber || null));

      case 'app_collab_deny':
        return toolOk('ok', await collab.deny(args.issueNumber));

      case 'app_collab_list_access':
        return toolOk('ok', { access: await collab.listAccess(args.repo) });

      case 'app_collab_set_permission':
        return toolOk('ok', await collab.setPermission(args.repo, args.login, args.permission, args.invitationId || null));

      case 'app_collab_revoke':
        return toolOk('ok', await collab.revoke(args.repo, args.login, args.invitationId || null));

      case 'app_collab_add_direct':
        return toolOk('ok', await collab.addDirect(args.repo, args.login, args.permission));

      case 'app_open_url': {
        const u = String(args.url || '').trim();
        let parsedUrl;
        try { parsedUrl = new URL(u); } catch (_) {
          return toolErr('URL invalide.');
        }
        const cfg = collab.getConfig();
        const allowedHosts = new Set(['github.com']);
        if (cfg.org) allowedHosts.add(`${cfg.org.toLowerCase()}.github.io`);
        try {
          const wHost = new URL(cfg.oauthProxyUrl || 'https://latexnc-authf4e.naim-chaara.workers.dev').hostname.toLowerCase();
          if (wHost) allowedHosts.add(wHost);
        } catch (_) {}
        if (parsedUrl.protocol !== 'https:' || !allowedHosts.has(parsedUrl.hostname.toLowerCase())) {
          return toolErr('URL non autorisée (seuls github.com, votre portail GitHub Pages et votre Worker configuré sont permis).');
        }
        if (process.platform === 'win32') {
          spawn('rundll32.exe', ['url.dll,FileProtocolHandler', u], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
        } else {
          openOrRevealFile(u, false);
        }
        return toolOk('ok', { opened: true, url: u });
      }

      case 'app_update_project': {
        const proj = pm.updateProjectSettings(args.projectId, args);
        let remoteRenamed = false;
        let remoteRenameError = '';
        if (args.name !== undefined && String(args.name).trim() && proj.type === 'shared' && proj.remote && proj.remote.repo) {
          try {
            const renamed = await collab.renameRepo(proj.remote.repo, proj.name);
            if (renamed && renamed.repo) {
              proj.remote.repo = renamed.repo;
              pm._saveState();
              remoteRenamed = true;
            }
          } catch (err) {
            remoteRenameError = err && err.message ? err.message : String(err);
          }
        }
        return toolOk('ok', { ...buildStatePayload(proj.id), remoteRenamed, remoteRenameError });
      }

      case 'app_copy_project': {
        const copy = pm.copyProject(args.projectId, args.newName);
        return toolOk('ok', buildStatePayload(copy.id));
      }

      case 'app_remove_project': {
        const res = pm.removeProject(args.projectId, Boolean(args.deleteFiles));
        return toolOk('ok', { ...res, state: buildStatePayload(null) });
      }

      case 'app_bulk_remove_projects': {
        const ids = Array.isArray(args.projectIds) ? args.projectIds : [];
        let count = 0;
        for (const id of ids) {
          const r = pm.removeProject(id, Boolean(args.deleteFiles));
          if (r.removed) count++;
        }
        return toolOk('ok', { removedCount: count, state: buildStatePayload(null) });
      }

      case 'app_read_file':
        return toolOk('ok', pm.readFile(args.projectId, args.filePath));

      case 'app_write_file': {
        const saved = pm.writeFile(args.projectId, args.filePath, args.content, Boolean(args.isBase64));
        const proj = pm.getProject(args.projectId);
        const files = proj ? pm.listFilesInDir(proj.path, 500, proj.mainFile) : [];
        if (proj && !args.isBase64) {
          historyStore.recordSnapshot(proj.id, proj.path, files, { reason: `save:${toPosixRel(args.filePath)}` });
        }
        return toolOk('ok', {
          saved,
          files,
          autocomplete: proj ? buildAutocompleteIndex(proj.path, files) : undefined,
        });
      }

      case 'app_create_folder': {
        const created = pm.createFolder(args.projectId, args.folderPath);
        const proj = pm.getProject(args.projectId);
        const files = proj ? pm.listFilesInDir(proj.path, 500, proj.mainFile) : [];
        if (proj) historyStore.recordSnapshot(proj.id, proj.path, files, { reason: `mkdir:${created.path}` });
        return toolOk('ok', { created, files });
      }

      case 'app_rename_path': {
        const renamed = pm.renamePath(args.projectId, args.oldPath, args.newPath);
        const proj = pm.getProject(args.projectId);
        const files = proj ? pm.listFilesInDir(proj.path, 500, proj.mainFile) : [];
        if (proj) historyStore.recordSnapshot(proj.id, proj.path, files, { reason: `rename:${renamed.oldPath}->${renamed.newPath}` });
        return toolOk('ok', { renamed, files, activeProject: sanitizeProject(proj) });
      }

      case 'app_move_paths': {
        const res = pm.movePaths(args.projectId, args.sources || [], args.targetFolder || '');
        const proj = pm.getProject(args.projectId);
        const files = proj ? pm.listFilesInDir(proj.path, 500, proj.mainFile) : [];
        if (proj && res.moved.length) historyStore.recordSnapshot(proj.id, proj.path, files, { reason: `move:${res.moved.length}` });
        return toolOk('ok', { ...res, files, activeProject: sanitizeProject(proj) });
      }

      case 'app_delete_path': {
        const del = pm.deletePath(args.projectId, args.targetPath);
        const proj = pm.getProject(args.projectId);
        const files = proj ? pm.listFilesInDir(proj.path, 500, proj.mainFile) : [];
        if (proj && del.deleted) historyStore.recordSnapshot(proj.id, proj.path, files, { reason: `delete:${del.path}` });
        return toolOk('ok', { del, files });
      }

      case 'app_delete_paths': {
        const res = pm.deletePaths(args.projectId, args.paths || []);
        const proj = pm.getProject(args.projectId);
        const files = proj ? pm.listFilesInDir(proj.path, 500, proj.mainFile) : [];
        if (proj && res.deleted.length) historyStore.recordSnapshot(proj.id, proj.path, files, { reason: `delete:${res.deleted.length}` });
        return toolOk('ok', { ...res, files });
      }

      case 'app_download_paths': {
        const proj = pm.getProject(args.projectId);
        if (!proj) return toolErr('Aucun projet actif.');
        const rels = Array.isArray(args.paths) ? args.paths.map(toPosixRel).filter(Boolean) : [];
        if (!rels.length) return toolErr('Aucun élément sélectionné.');
        if (rels.length === 1) {
          const singleFull = safeResolveInProject(proj.path, rels[0]);
          if (fs.existsSync(singleFull) && fs.statSync(singleFull).isFile()) {
            const dlg = await promptNativeSaveDialog(path.basename(singleFull), 'Tous les fichiers (*.*)|*.*', 'Télécharger le fichier...');
            if (dlg.cancelled || !dlg.chosenPath) return toolOk('ok', { saved: false, cancelled: true });
            fs.mkdirSync(path.dirname(dlg.chosenPath), { recursive: true });
            fs.copyFileSync(singleFull, dlg.chosenPath);
            return toolOk('ok', { saved: true, savedPath: dlg.chosenPath });
          }
        }
        const defaultZip = rels.length === 1 ? `${path.basename(rels[0])}.zip` : `${proj.name || 'selection'}.zip`;
        const dlg = await promptNativeSaveDialog(defaultZip, 'Archive ZIP (*.zip)|*.zip', 'Télécharger en ZIP...');
        if (dlg.cancelled || !dlg.chosenPath) return toolOk('ok', { saved: false, cancelled: true });
        const stageDir = path.join(os.tmpdir(), `latexnc_dl_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`);
        fs.mkdirSync(stageDir, { recursive: true });
        try {
          const copyRec = (srcFull, relDst) => {
            const dst = safeResolveInProject(stageDir, relDst);
            if (fs.statSync(srcFull).isDirectory()) {
              fs.mkdirSync(dst, { recursive: true });
              for (const ent of fs.readdirSync(srcFull, { withFileTypes: true })) {
                copyRec(path.join(srcFull, ent.name), `${relDst}/${ent.name}`);
              }
            } else {
              fs.mkdirSync(path.dirname(dst), { recursive: true });
              fs.copyFileSync(srcFull, dst);
            }
          };
          for (const rp of rels) {
            const full = safeResolveInProject(proj.path, rp);
            if (fs.existsSync(full)) copyRec(full, rp);
          }
          fs.mkdirSync(path.dirname(dlg.chosenPath), { recursive: true });
          await new Promise((resolve, reject) => {
            if (process.platform === 'win32') {
              const ps = 'Add-Type -AssemblyName System.IO.Compression.FileSystem; if (Test-Path -LiteralPath $env:LNC_PS_DEST) { Remove-Item -Force -LiteralPath $env:LNC_PS_DEST }; [System.IO.Compression.ZipFile]::CreateFromDirectory($env:LNC_PS_SRC, $env:LNC_PS_DEST)';
              const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
                windowsHide: true,
                env: { ...process.env, LNC_PS_SRC: stageDir, LNC_PS_DEST: dlg.chosenPath },
              });
              let err = '';
              child.stderr.on('data', (d) => { err += d.toString('utf8'); });
              child.on('close', (c) => (c === 0 ? resolve() : reject(new Error(err || 'Erreur ZIP'))));
            } else {
              const child = spawn('zip', ['-qr', dlg.chosenPath, '.'], { cwd: stageDir });
              child.on('close', (c) => (c === 0 ? resolve() : reject(new Error('Erreur ZIP'))));
            }
          });
          return toolOk('ok', { saved: true, savedPath: dlg.chosenPath });
        } finally {
          try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch (_) {}
        }
      }

      case 'app_compile': {
        const proj = pm.getProject(args.projectId);
        if (!proj) return toolErr('Aucun projet actif.');
        if (args.mainFile || args.engine) pm.updateProjectSettings(proj.id, { mainFile: args.mainFile, engine: args.engine });
        const files = pm.listFilesInDir(proj.path, 500, proj.mainFile);
        historyStore.recordSnapshot(proj.id, proj.path, files, { reason: 'compile' });
        const res = await compiler.compile(proj, {
          draftMode: Boolean(args.draftMode),
          haltOnError: Boolean(args.haltOnError),
          fromScratch: Boolean(args.fromScratch),
        });
        return toolOk('ok', {
          ...res,
          pdfUri: res.pdfPath && fs.existsSync(res.pdfPath) ? pathToFileURL(res.pdfPath).href : null,
        });
      }

      case 'app_stop_compile':
        return toolOk('ok', compiler.stopCompile(args.projectId));

      case 'app_clear_cache': {
        const proj = pm.getProject(args.projectId);
        if (!proj) return toolErr('Aucun projet actif.');
        return toolOk('ok', compiler.clearCache(proj.path));
      }

      case 'app_get_page': {
        const proj = pm.getProject(args.projectId);
        if (!proj) return toolErr('Aucun projet actif.');
        const pageData = compiler.readRenderedPageBase64(proj.path, args.page);
        if (!pageData) return toolErr(`Page ${args.page} introuvable.`);
        return toolOk('ok', pageData);
      }

      case 'app_synctex_inverse': {
        const proj = pm.getProject(args.projectId);
        if (!proj) return toolErr('Aucun projet actif.');
        return toolOk('ok', await compiler.synctexInverse(proj, args.page, args.xPt, args.yPt, {
          buildId: args.buildId,
          dirty: Boolean(args.dirty),
          currentFile: args.currentFile,
          currentText: args.currentText,
        }));
      }

      case 'app_synctex_forward': {
        const proj = pm.getProject(args.projectId);
        if (!proj) return toolErr('Aucun projet actif.');
        return toolOk('ok', await compiler.synctexForward(proj, args.filePath, args.line, args.column || 0, {
          buildId: args.buildId,
        }));
      }

      case 'app_get_mathjax_bundle': {
        const candidates = [
          path.join(path.dirname(UI_HTML_PATH), 'vendor', 'tex-svg-full.js'),
          path.join(os.homedir(), '.gemini', 'antigravity', 'scratch', 'latexnc-plugin', 'ui', 'vendor', 'tex-svg-full.js'),
        ];
        const found = candidates.find((p) => fs.existsSync(p));
        if (!found) return toolErr('Bundle MathJax local introuvable.');
        return toolOk('ok', { code: fs.readFileSync(found, 'utf8') });
      }

      case 'app_get_project_macros': {
        const proj = pm.getProject(args.projectId);
        if (!proj) return toolOk('ok', { macros: {}, hash: '0' });
        const files = pm.listFilesInDir(proj.path, 200, proj.mainFile);
        const sources = [];
        for (const f of files) {
          if (f.isDir || !/\.(?:tex|sty|cls|ltx)$/i.test(f.path)) continue;
          try {
            const full = safeResolveInProject(proj.path, f.path);
            if (fs.statSync(full).size <= 250 * 1024) sources.push(fs.readFileSync(full, 'utf8'));
          } catch (_) {}
        }
        if (args.extraSource) sources.push(String(args.extraSource));
        return toolOk('ok', extractLatexMacros(sources));
      }

      case 'app_download_pdf': {
        const proj = pm.getProject(args.projectId);
        if (!proj) return toolErr('Aucun projet actif.');
        const buildPdf = compiler.getBuildPdfPath(proj.path, proj.mainFile);
        const rootPdf = compiler.getRootPdfPath(proj.path, proj.mainFile);
        const pdfPath = fs.existsSync(buildPdf) ? buildPdf : fs.existsSync(rootPdf) ? rootPdf : null;
        if (!pdfPath) return toolErr('Aucun PDF compilé pour ce projet. Cliquez d’abord sur Recompiler.');

        const stem = path.basename(pdfPath, '.pdf');
        const safeProjName = String(proj.name || 'document')
          .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'document';
        const defaultName = stem.toLowerCase() === 'main' ? `${safeProjName}.pdf` : `${stem}.pdf`;

        const dlg = await promptNativeSaveDialog(defaultName, 'Fichiers PDF (*.pdf)|*.pdf|Tous les fichiers (*.*)|*.*', 'Enregistrer le PDF sous...');
        if (dlg.cancelled || !dlg.chosenPath) {
          return toolOk('ok', { saved: false, cancelled: true });
        }
        fs.mkdirSync(path.dirname(dlg.chosenPath), { recursive: true });
        fs.copyFileSync(pdfPath, dlg.chosenPath);
        const st = fs.statSync(dlg.chosenPath);
        const out = {
          saved: true,
          cancelled: false,
          usedDialog: !dlg.fallback,
          fileName: path.basename(dlg.chosenPath),
          savedPath: dlg.chosenPath,
          size: st.size,
        };
        // On Linux remote devboxes (no Windows SaveFileDialog), include base64 fallback
        if (dlg.fallback && st.size <= 7 * 1024 * 1024) {
          out.base64 = fs.readFileSync(dlg.chosenPath).toString('base64');
        }
        return toolOk('ok', out);
      }

      case 'app_open_pdf': {
        const proj = pm.getProject(args.projectId);
        if (!proj) return toolErr('Aucun projet actif.');
        let target = args.filePath && fs.existsSync(args.filePath) ? args.filePath : null;
        if (!target) {
          const buildPdf = compiler.getBuildPdfPath(proj.path, proj.mainFile);
          const rootPdf = compiler.getRootPdfPath(proj.path, proj.mainFile);
          target = fs.existsSync(buildPdf) ? buildPdf : fs.existsSync(rootPdf) ? rootPdf : null;
        }
        if (!target) return toolErr('Aucun PDF compilé trouvé.');
        openOrRevealFile(target, Boolean(args.reveal));
        return toolOk('ok', { opened: true, path: target, reveal: Boolean(args.reveal) });
      }

      case 'app_export_zip': {
        const proj = pm.getProject(args.projectId);
        if (!proj) return toolErr('Aucun projet actif.');
        const safeName = String(proj.name || 'projet-latex')
          .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'projet_latex';
        const dlg = await promptNativeSaveDialog(`${safeName}.zip`, 'Archive ZIP (*.zip)|*.zip', 'Exporter les sources (.zip)...');
        if (dlg.cancelled || !dlg.chosenPath) return toolOk('ok', { saved: false, cancelled: true });
        const files = pm.listFilesInDir(proj.path, 500, proj.mainFile);
        await createProjectZip(proj.path, files, dlg.chosenPath);
        return toolOk('ok', { saved: true, cancelled: false, fileName: path.basename(dlg.chosenPath), savedPath: dlg.chosenPath });
      }

      case 'app_download_output_file': {
        const proj = pm.getProject(args.projectId);
        if (!proj) return toolErr('Aucun projet actif.');
        const safeBase = path.basename(String(args.fileName || ''));
        const src = path.join(compiler.getBuildDir(proj.path), safeBase);
        if (!fs.existsSync(src)) return toolErr(`Fichier de sortie introuvable : ${safeBase}`);
        const dlg = await promptNativeSaveDialog(safeBase, 'Tous les fichiers (*.*)|*.*', `Enregistrer ${safeBase} sous...`);
        if (dlg.cancelled || !dlg.chosenPath) return toolOk('ok', { saved: false, cancelled: true });
        fs.copyFileSync(src, dlg.chosenPath);
        return toolOk('ok', { saved: true, cancelled: false, fileName: path.basename(dlg.chosenPath), savedPath: dlg.chosenPath });
      }

      case 'app_search_project': {
        const proj = pm.getProject(args.projectId);
        if (!proj) return toolErr('Aucun projet actif.');
        const files = pm.listFilesInDir(proj.path, 500, proj.mainFile);
        return toolOk('ok', searchProjectFiles(proj.path, files, args.query, args));
      }

      case 'app_word_count': {
        const proj = pm.getProject(args.projectId);
        if (!proj) return toolErr('Aucun projet actif.');
        const files = pm.listFilesInDir(proj.path, 500, proj.mainFile);
        return toolOk('ok', computeWordCount(proj.path, files));
      }

      case 'app_get_autocomplete': {
        const proj = pm.getProject(args.projectId);
        if (!proj) return toolErr('Aucun projet actif.');
        const files = pm.listFilesInDir(proj.path, 500, proj.mainFile);
        return toolOk('ok', buildAutocompleteIndex(proj.path, files));
      }

      case 'app_history_list':
        return toolOk('ok', { versions: historyStore.list(args.projectId) });

      case 'app_history_diff': {
        const proj = pm.getProject(args.projectId);
        if (!proj) return toolErr('Aucun projet actif.');
        return toolOk('ok', historyStore.diffAgainstCurrent(proj.id, args.versionId, proj.path, args.file));
      }

      case 'app_history_label':
        return toolOk('ok', { version: historyStore.labelVersion(args.projectId, args.versionId, args.label) });

      case 'app_history_restore': {
        const proj = pm.assertWritable(args.projectId);
        const filesBefore = pm.listFilesInDir(proj.path, 500, proj.mainFile);
        const info = historyStore.restoreVersion(proj.id, args.versionId, proj.path, filesBefore);
        return toolOk('ok', { info, state: buildStatePayload(proj.id) });
      }

      case 'app_comments_list':
        return toolOk('ok', { comments: commentStore.list(args.projectId) });

      case 'app_comments_add':
        return toolOk('ok', { comments: commentStore.add(args.projectId, args) });

      case 'app_comments_reply':
        return toolOk('ok', { comments: commentStore.reply(args.projectId, args.commentId, args.text) });

      case 'app_comments_toggle':
        return toolOk('ok', { comments: commentStore.toggleResolve(args.projectId, args.commentId) });

      case 'app_comments_delete':
        return toolOk('ok', { comments: commentStore.remove(args.projectId, args.commentId) });

      case 'app_save_settings':
        return toolOk('ok', { settings: settingsStore.save(args.settings) });

      default:
        return toolErr(`Outil inconnu : ${name}`);
    }
  } catch (err) {
    return toolErr(err && err.message ? err.message : String(err));
  }
}

function sendJson(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

async function handleRequest(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;
  if (id === undefined || id === null) return;

  try {
    switch (method) {
      case 'initialize': {
        const requestedVersion = (params && params.protocolVersion) || '2025-03-26';
        sendJson({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: requestedVersion,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
            },
            serverInfo: SERVER_INFO,
          },
        });
        return;
      }
      case 'ping':
        sendJson({ jsonrpc: '2.0', id, result: {} });
        return;
      case 'tools/list':
        sendJson({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
        return;
      case 'tools/call': {
        const result = await handleToolCall(params && params.name, (params && params.arguments) || {});
        sendJson({ jsonrpc: '2.0', id, result });
        return;
      }
      case 'resources/list':
        sendJson({
          jsonrpc: '2.0',
          id,
          result: {
            resources: [
              {
                uri: APP_URI,
                name: 'LaTeXNC',
                description: 'Studio LaTeX type Overleaf avec aperçu PDF, historique, révision et synchronisation agent',
                mimeType: 'text/html;profile=mcp-app',
                _meta: { ui: { prefersBorder: false } },
              },
            ],
          },
        });
        return;
      case 'resources/read': {
        const uri = params && params.uri;
        if (uri !== APP_URI) {
          sendJson({ jsonrpc: '2.0', id, error: { code: -32002, message: `Resource not found: ${uri}` } });
          return;
        }
        let uiHtml = fs.readFileSync(UI_HTML_PATH, 'utf8');
        if (fs.existsSync(TOKENS_CSS_PATH)) {
          uiHtml = uiHtml.replace('/* __LATEXNC_TOKENS_CSS__ */', () => fs.readFileSync(TOKENS_CSS_PATH, 'utf8'));
        }
        sendJson({
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri: APP_URI,
                mimeType: 'text/html;profile=mcp-app',
                text: uiHtml,
                _meta: { ui: { prefersBorder: false } },
              },
            ],
          },
        });
        return;
      }
      default:
        sendJson({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  } catch (err) {
    sendJson({ jsonrpc: '2.0', id, error: { code: -32603, message: err && err.message ? err.message : String(err) } });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try { handleRequest(JSON.parse(trimmed)); }
  catch (err) { process.stderr.write(`[latexnc] Invalid JSON: ${err.message}\n`); }
});

process.on('uncaughtException', (err) => {
  process.stderr.write(`[latexnc] Uncaught exception: ${err.stack || err.message}\n`);
});
process.on('unhandledRejection', (err) => {
  process.stderr.write(`[latexnc] Unhandled rejection: ${err && err.stack ? err.stack : err}\n`);
});

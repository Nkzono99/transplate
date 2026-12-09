// Only this allowlist and production dependencies enter app.asar.
module.exports = {
  appId: 'io.transplate.desktop',
  productName: 'Transplate',
  executableName: 'Transplate',
  directories: { output: 'release', buildResources: 'build' },
  files: ['dist/**/*', 'dist-electron/**/*.js', 'dist-electron/**/*.cjs', 'package.json', '!**/*.map'],
  asar: true,
  extraFiles: [
    { from: 'LICENSE', to: 'LICENSE.Transplate.txt' },
    { from: 'NOTICE', to: 'NOTICE.Transplate.txt' },
    { from: 'docs/THIRD_PARTY_NOTICES.md', to: 'THIRD_PARTY_NOTICES.md' },
    { from: 'docs/licenses', to: 'licenses' },
  ],
  npmRebuild: false,
  publish: [{ provider: 'github', owner: 'Nkzono99', repo: 'transplate', releaseType: 'release' }],
  win: {
    icon: 'build/icon.ico',
    target: [{ target: 'nsis', arch: ['x64'] }],
    requestedExecutionLevel: 'asInvoker',
    // Configure CSC_LINK/CSC_KEY_PASSWORD to enable publisher verification.
    verifyUpdateCodeSignature: Boolean(process.env.CSC_LINK || process.env.CSC_NAME),
  },
  nsis: {
    installerIcon: 'build/icon.ico',
    uninstallerIcon: 'build/icon.ico',
    artifactName: 'Transplate-Setup-${version}-${arch}.${ext}',
    oneClick: true,
    perMachine: false,
    allowElevation: false,
    packElevateHelper: false,
    allowToChangeInstallationDirectory: false,
    deleteAppDataOnUninstall: false,
    createDesktopShortcut: false,
    shortcutName: 'Transplate',
    include: 'build/installer.nsh',
  },
};

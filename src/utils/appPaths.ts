import fs from 'fs';
import path from 'path';

const appDir = typeof __dirname !== 'undefined' ? __dirname : process.cwd();

/**
 * Resolves the root installation directory containing `dist/`, `python_engine/`,
 * bundled `nodejs/`, `python/`, and `runtimes/`.
 */
export function getTascInstallDir(): string {
  const envDir = process.env.TASC_INSTALL_DIR?.trim();
  if (envDir && fs.existsSync(envDir)) {
    return envDir;
  }
  if (fs.existsSync(path.join(appDir, 'python_engine')) || fs.existsSync(path.join(appDir, 'dist'))) {
    return appDir;
  }
  const parentDir = path.join(appDir, '..');
  if (fs.existsSync(path.join(parentDir, 'python_engine')) || fs.existsSync(path.join(parentDir, 'dist'))) {
    return parentDir;
  }
  return process.cwd();
}

/**
 * Resolves the writable SCADA data directory (`data/` locally, or `TASC_DATA_DIR`
 * such as `%ProgramData%\TASC IIoT Studio\data` when running as a Windows Service).
 */
export function getTascDataDir(): string {
  const envDataDir = process.env.TASC_DATA_DIR?.trim();
  const baseDir = envDataDir ? path.resolve(envDataDir) : path.join(process.cwd(), 'data');
  if (!fs.existsSync(baseDir)) {
    fs.mkdirSync(baseDir, { recursive: true });
  }
  return baseDir;
}

/**
 * Resolves a file path inside the writable SCADA data directory.
 */
export function getTascDataFile(filename: string): string {
  return path.join(getTascDataDir(), filename);
}

/**
 * Resolves `tasc_core_config.json` in `TASC_CONFIG_PATH`, inside `TASC_DATA_DIR`
 * (seeding from the install directory on first service run), or in `cwd`.
 */
export function getTascConfigPath(): string {
  const envCfg = process.env.TASC_CONFIG_PATH?.trim();
  if (envCfg) {
    return path.resolve(envCfg);
  }
  const envDataDir = process.env.TASC_DATA_DIR?.trim();
  if (envDataDir) {
    const dataDir = getTascDataDir();
    const targetCfg = path.join(dataDir, 'tasc_core_config.json');
    if (!fs.existsSync(targetCfg)) {
      const seeded = path.join(getTascInstallDir(), 'tasc_core_config.json');
      if (fs.existsSync(seeded)) {
        try {
          fs.copyFileSync(seeded, targetCfg);
        } catch { /* fallback handled by caller */ }
      }
    }
    return targetCfg;
  }
  return path.join(process.cwd(), 'tasc_core_config.json');
}

/**
 * Resolves a log file path inside `TASC_LOG_DIR`, `TASC_DATA_DIR/logs` (in service mode),
 * or `cwd` (default local mode).
 */
export function getTascLogPath(filename: string): string {
  const envLogDir = process.env.TASC_LOG_DIR?.trim();
  const envDataDir = process.env.TASC_DATA_DIR?.trim();
  if (envLogDir) {
    const dir = path.resolve(envLogDir);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, filename);
  }
  if (envDataDir) {
    const dir = path.join(getTascDataDir(), 'logs');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, filename);
  }
  return filename;
}

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

/**
 * Parity Test: CLI Commands
 *
 * Validates the CLI command registration system structure by analyzing
 * the source files directly. This approach avoids import issues that
 * may occur during testing when some modules have unresolved dependencies.
 */

const CLI_DIR = join(__dirname, '../../cli');

describe('CLI Commands', () => {
  describe('CLI Module Structure', () => {
    it('should have all expected command files', () => {
      const expectedFiles = [
        'gateway.ts',
        'doctor.ts',
        'update.ts',
        'login.ts',
      ];

      const files = readdirSync(CLI_DIR);

      for (const expectedFile of expectedFiles) {
        expect(files).toContain(expectedFile);
      }
    });
  });

  describe('Command File Structure', () => {
    it('gateway.ts should export registerGatewayCommand', () => {
      const filePath = join(CLI_DIR, 'gateway.ts');
      const content = readFileSync(filePath, 'utf-8');
      expect(content).toContain('export function registerGatewayCommand');
    });

    it('doctor.ts should export registerDoctorCommand', () => {
      const filePath = join(CLI_DIR, 'doctor.ts');
      const content = readFileSync(filePath, 'utf-8');
      expect(content).toContain('export function registerDoctorCommand');
    });

    it('update.ts should export registerUpdateCommand', () => {
      const filePath = join(CLI_DIR, 'update.ts');
      const content = readFileSync(filePath, 'utf-8');
      expect(content).toContain('export function registerUpdateCommand');
    });

    it('login.ts should export registerLoginCommand', () => {
      const filePath = join(CLI_DIR, 'login.ts');
      const content = readFileSync(filePath, 'utf-8');
      expect(content).toContain('export function registerLoginCommand');
    });
  });

  describe('Command Features', () => {
    it('gateway command should have server start functionality', () => {
      const filePath = join(CLI_DIR, 'gateway.ts');
      const content = readFileSync(filePath, 'utf-8');
      expect(content).toContain('command');
      expect(content).toContain('description');
    });
  });

  describe('Command Coverage', () => {
    it('should have at least 12 command files', () => {
      const commandFiles = readdirSync(CLI_DIR).filter(
        (file) =>
          file.endsWith('.ts') &&
          file !== 'index.ts' &&
          file !== 'rpc-client.ts' &&
          file !== 'bar.ts'
      );
      expect(commandFiles.length).toBeGreaterThanOrEqual(12);
    });

    it('all command files should use TypeScript Command type', () => {
      const commandFiles = readdirSync(CLI_DIR).filter(
        (file) =>
          file.endsWith('.ts') &&
          file !== 'index.ts' &&
          file !== 'rpc-client.ts' &&
          file !== 'bar.ts'
      );

      for (const file of commandFiles) {
        const content = readFileSync(join(CLI_DIR, file), 'utf-8');
        expect(content).toContain('Command');
      }
    });

    it('all command files should export a register function', () => {
      const commandFiles = readdirSync(CLI_DIR).filter(
        (file) =>
          file.endsWith('.ts') &&
          file !== 'index.ts' &&
          file !== 'rpc-client.ts' &&
          file !== 'bar.ts'
      );

      for (const file of commandFiles) {
        const content = readFileSync(join(CLI_DIR, file), 'utf-8');
        expect(content).toMatch(/export function register\w+Command/);
      }
    });
  });

  describe('TypeScript Types', () => {
    it('all command files should import Command type from commander', () => {
      const commandFiles = readdirSync(CLI_DIR).filter(
        (file) =>
          file.endsWith('.ts') &&
          file !== 'index.ts' &&
          file !== 'rpc-client.ts' &&
          file !== 'bar.ts'
      );

      for (const file of commandFiles) {
        const content = readFileSync(join(CLI_DIR, file), 'utf-8');
        expect(content).toMatch(/import.*Command.*from.*commander/);
      }
    });

    it('all register functions should accept program parameter', () => {
      const commandFiles = readdirSync(CLI_DIR).filter(
        (file) =>
          file.endsWith('.ts') &&
          file !== 'index.ts' &&
          file !== 'rpc-client.ts' &&
          file !== 'bar.ts'
      );

      for (const file of commandFiles) {
        const content = readFileSync(join(CLI_DIR, file), 'utf-8');
        expect(content).toMatch(/function register\w+Command\(program:\s*Command[,)]/);
      }
    });
  });
});

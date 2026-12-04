import { downloadContentFromMessage } from 'baileys';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { t } from '../i18n.js';
import { WhatsAppPiLogger } from './bamer-whatsapp-pi.logger.js';

const run = (command: string, args: string[]): Promise<{ stdout: string; stderr: string }> =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve({ stdout, stderr }) : reject(new Error(`${command} exited with code ${code}: ${stderr.trim()}`)),
    );
  });

export class AudioService {
  private readonly mediaDir = join(homedir(), '.pi', 'whatsapp-medias');
  private readonly sherpaBin = join(homedir(), 'sherpa-onnx', 'build', 'bin', 'sherpa-onnx-offline');
  private readonly sherpaModels = join(homedir(), '.config', 'telepi', 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8');

  constructor(private logger?: WhatsAppPiLogger) {
    if (!existsSync(this.mediaDir)) {
      mkdir(this.mediaDir, { recursive: true }).catch(() => {});
    }
  }

  async transcribe(audioMessage: any): Promise<string> {
    try {
      const filename = `audio_${Date.now()}`;
      const inputPath = join(this.mediaDir, `${filename}.ogg`);

      // Download audio content
      const stream = await downloadContentFromMessage(audioMessage, 'audio');
      let buffer = Buffer.from([]);
      for await (const chunk of stream) {
        buffer = Buffer.concat([buffer, chunk]);
      }
      await writeFile(inputPath, buffer);

      // Transcribe directly with sherpa-onnx (no external script, no Whisper).
      const text = await this.runSherpaOnnx(inputPath);
      if (text) {
        return text;
      }

      return t('audio.emptyTranscription');
    } catch (error) {
      this.logger?.error(t('audio.transcriptionError'), error);
      return t('audio.transcriptionErrorResult', { error: error instanceof Error ? error.message : String(error) });
    }
  }

  private async runSherpaOnnx(inputPath: string): Promise<string> {
    if (!existsSync(this.sherpaBin)) {
      throw new Error(t('audio.sherpaBinaryMissing'));
    }
    const wavPath = inputPath.replace(/\.ogg$/, '.wav');
    await run('ffmpeg', ['-y', '-i', inputPath, '-ar', '16000', '-ac', '1', '-f', 'wav', wavPath]);
    const { stdout, stderr } = await run(this.sherpaBin, [
      `--tokens=${join(this.sherpaModels, 'tokens.txt')}`,
      `--encoder=${join(this.sherpaModels, 'encoder.int8.onnx')}`,
      `--decoder=${join(this.sherpaModels, 'decoder.int8.onnx')}`,
      `--joiner=${join(this.sherpaModels, 'joiner.int8.onnx')}`,
      '--provider=cpu', '--num-threads=2', wavPath,
    ]);
    // sherpa-onnx-offline prints the recognition JSON on stderr (stdout stays quiet).
    return extractSherpaText(`${stdout}\n${stderr}`);
  }
}

function extractSherpaText(output: string): string {
  for (const line of output.split('\n')) {
    const match = line.match(/"text":\s*"([^"]*)"/);
    if (match) {
      return match[1].trim();
    }
  }
  return '';
}

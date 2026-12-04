// Text to image skill: SD-Turbo in a single step through onnxruntime-node
import { AutoTokenizer, RawImage, Tensor } from "@huggingface/transformers";
import * as ort from "onnxruntime-node";
import path from "node:path";
import { access, mkdir } from "node:fs/promises";
import type { Skill } from "../../abstract/Agent.js";
import "dotenv/config";

const MODEL = "stabilityai/sd-turbo";
const SIZE = 512;
const LATENT = SIZE / 8;
const SIGMA = 14.6146;
const SCALE = 0.18215;
const OUTPUT = "./workspace";

type Sessions = {
    tokenizer: any;
    textEncoder: ort.InferenceSession;
    unet: ort.InferenceSession;
    vae: ort.InferenceSession;
};

let sessions: Sessions | undefined;

function modelDirectory() {
    const root = process.env.LOCAL_MODEL_PATH;
    if (!root) throw new Error("LOCAL_MODEL_PATH is missing from .env");
    return path.resolve(root, MODEL);
}

async function load(): Promise<Sessions> {
    if (sessions) return sessions;

    const directory = modelDirectory();
    const onnx = path.join(directory, "onnx");
    const files = ["text_encoder.onnx", "unet.onnx", "vae_decoder.onnx"];

    for (const file of files) {
        try {
            await access(path.join(onnx, file));
        } catch {
            throw new Error(`Missing ${file}. Place ${MODEL} weights in ${onnx}`);
        }
    }

    const options: ort.InferenceSession.SessionOptions = { executionProviders: ["webgpu"] };

    const [tokenizer, textEncoder, unet, vae] = await Promise.all([
        AutoTokenizer.from_pretrained(MODEL, { local_files_only: true }),
        ort.InferenceSession.create(path.join(onnx, files[0]!), options),
        ort.InferenceSession.create(path.join(onnx, files[1]!), options),
        ort.InferenceSession.create(path.join(onnx, files[2]!), options),
    ]);

    sessions = { tokenizer, textEncoder, unet, vae };
    return sessions;
}

function random(seed: number) {
    let state = seed >>> 0;
    return () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 4294967296;
    };
}

function noise(count: number, seed: number) {
    const next = random(seed);
    const data = new Float32Array(count);
    for (let i = 0; i < count; i++) {
        const u = Math.max(next(), 1e-7);
        const v = next();
        data[i] = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) * SIGMA;
    }
    return data;
}

function toOrt(tensor: any) {
    return new ort.Tensor(tensor.type, tensor.data, tensor.dims);
}

function toImage(data: Float32Array) {
    const pixels = new Uint8ClampedArray(data.length);
    for (let i = 0; i < data.length; i++) {
        pixels[i] = Math.min(255, Math.max(0, Math.round((data[i]! / 2 + 0.5) * 255)));
    }
    return RawImage.fromTensor(new Tensor("uint8", pixels, [3, SIZE, SIZE]), "CHW");
}

async function run(prompt: string) {
    const { tokenizer, textEncoder, unet, vae } = await load();

    const tokens = tokenizer(prompt, { padding: "max_length", max_length: 77, truncation: true });
    const encoded = await textEncoder.run({ input_ids: toOrt(tokens.input_ids) });
    const hidden = encoded.last_hidden_state!;

    const count = 4 * LATENT * LATENT;
    const latents = noise(count, Date.now() & 0xffff);
    const scaled = Float32Array.from(latents, value => value / Math.sqrt(SIGMA * SIGMA + 1));

    const predicted = await unet.run({
        sample: new ort.Tensor("float32", scaled, [1, 4, LATENT, LATENT]),
        timestep: new ort.Tensor("int64", BigInt64Array.from([999n]), [1]),
        encoder_hidden_states: hidden,
    });

    const residual = predicted.out_sample as ort.Tensor;
    const data = residual.data as Float32Array;
    const denoised = Float32Array.from(latents, (value, i) => (value - SIGMA * data[i]!) / SCALE);

    const decoded = await vae.run({
        latent_sample: new ort.Tensor("float32", denoised, [1, 4, LATENT, LATENT]),
    });

    await mkdir(OUTPUT, { recursive: true });
    const file = path.join(OUTPUT, `image-${Date.now()}.png`);
    await toImage(decoded.sample!.data as Float32Array).save(file);

    return file;
}

const imageSkill: Skill = {
    name: "image",
    description: "Generates a PNG from a text prompt and returns the file path",
    run,
};

export default imageSkill;

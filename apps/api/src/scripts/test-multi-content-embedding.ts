import { GoogleGenAI } from "@google/genai";

import { resolve } from "node:path";
import { existsSync } from "node:fs";

// Load the monorepo root .env
const envPath = resolve(process.cwd(), "../../.env");

if (existsSync(envPath) && !process.env.GEMINI_API_KEY) {
    process.loadEnvFile(envPath);
}

const apiKey = process.env.GEMINI_API_KEY;

if (!apiKey) {
    throw new Error(
        `GEMINI_API_KEY missing. Checked environment and ${envPath}`
    );
}

const ai = new GoogleGenAI({ apiKey });

const samples = [
    {
        id: "dish-1",
        text: "Paneer Butter Masala: creamy tomato gravy with soft paneer.",
    },
    {
        id: "dish-2",
        text: "Chicken Biryani: aromatic rice cooked with chicken and spices.",
    },
    {
        id: "dish-3",
        text: "Veg Hakka Noodles: stir-fried noodles with vegetables.",
    },
    {
        id: "dish-4",
        text: "Dal Makhani: slow-cooked black lentils in creamy gravy.",
    },
    {
        id: "dish-5",
        text: "Masala Dosa: crispy rice crepe filled with spiced potato.",
    },
];

async function main() {
    const start = Date.now();

    const response = await ai.models.embedContent({
        model: "gemini-embedding-2",

        // Important: each input must be its own Content object.
        contents: samples.map((sample) => ({
            parts: [{ text: sample.text }],
        })),

        config: {
            outputDimensionality: 768,
        },
    });

    const embeddings = response.embeddings ?? [];

    console.log("Inputs:", samples.length);
    console.log("Embeddings returned:", embeddings.length);
    console.log("Latency:", Date.now() - start, "ms");

    if (embeddings.length !== samples.length) {
        throw new Error(
            `Expected ${samples.length} embeddings, got ${embeddings.length}`
        );
    }

    for (let i = 0; i < samples.length; i++) {
        const sample = samples[i]!;
        const values = embeddings[i]?.values;

        if (!values || values.length !== 768) {
            throw new Error(`Invalid embedding for ${sample.id}`);
        }

        console.log({
            dishId: sample.id,
            dimensions: values.length,
            sampleValues: values.slice(0, 4),
        });
    }

    console.log("SUCCESS: One independent vector per input.");
}

main().catch(console.error);
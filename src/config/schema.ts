import { z } from "zod"

export const ConfigSchema = z.object({
    banks: z.array(z.object({
        name: z.enum(["simplii", "cibc", "rbc", "neofinancial"]),
        actualAccountId: z.string().min(1),
        dateFormat: z.string().min(1),
        columns: z.object({
            date: z.string().min(1),
            description: z.string().min(1),
            fundsOut: z.string().min(1),
            fundsIn: z.string().min(1)
        }),
    })).min(1)
});

export type Config = z.infer<typeof ConfigSchema>;
'use strict';

const { z } = require('zod');
const { ApiError } = require('./errors');

function parseBody(schema, req) {
  const result = schema.safeParse(req.body);
  if (!result.success) {
    throw new ApiError(400, 'validation_error', 'Invalid request body',
      result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return result.data;
}

const schemas = {
  register: z.object({
    email: z.string().email('Valid email required'),
    password: z.string().min(8, 'Password must be at least 8 characters').max(128),
    display_name: z.string().min(1).max(64),
    locale: z.enum(['uz', 'en', 'ru']).optional(),
  }),
  login: z.object({
    email: z.string().email('Valid email required'),
    password: z.string().min(1, 'Password required'),
  }),
  telegram: z.object({
    initData: z.string().min(20, 'initData is required'),
  }),
  updateProfile: z.object({
    display_name: z.string().min(1).max(64).optional(),
    locale: z.enum(['uz', 'en', 'ru']).optional(),
    tz_offset_min: z.number().int().min(-720).max(840).optional(),
  }),
  completeLesson: z.object({
    answers: z.array(z.number().int().min(0).max(9)).max(10).default([]),
  }),
  mentorChat: z.object({
    message: z.string().min(1, 'Message is required').max(4000),
  }),
  clickInitiate: z.object({
    amount: z.number().int('Amount must be an integer in UZS').min(1000, 'Minimum 1000 UZS').max(10000000, 'Maximum 10,000,000 UZS'),
  }),
};

module.exports = { parseBody, schemas };

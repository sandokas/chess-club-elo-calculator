import type { Db } from "@chess-club/db";
import { clubs, clubMemberships } from "@chess-club/db";
import { eq } from "drizzle-orm";
import { createNotFoundError } from "../lib/errors.js";

export type ClubInput = {
  name: string;
  description?: string;
  city?: string;
  country?: string;
};

export type ClubUpdate = {
  name?: string;
  description?: string;
  city?: string;
  country?: string;
};

export function generateSlug(name: string): string {
  const trimmedName = name.trim();
  return trimmedName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

type ClubDb = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

async function slugExistsIn(db: ClubDb, slug: string): Promise<boolean> {
  const result = await db.select({ id: clubs.id }).from(clubs).where(eq(clubs.slug, slug)).limit(1);
  return result.length > 0;
}

export async function listClubsForUser(db: Db, userId: string) {
  const result = await db.select({
    id: clubs.id,
    name: clubs.name,
    slug: clubs.slug,
    description: clubs.description,
    city: clubs.city,
    country: clubs.country,
    createdAt: clubs.createdAt,
    updatedAt: clubs.updatedAt
  }).from(clubMemberships)
  .innerJoin(clubs, eq(clubs.id, clubMemberships.clubId))
  .where(eq(clubMemberships.userId, userId))
  .orderBy(clubs.name);
  
  return result;
}

export const listClubs = listClubsForUser;

export async function getClubById(db: Db, clubId: string) {
  const result = await db.select({
    id: clubs.id,
    name: clubs.name,
    slug: clubs.slug,
    description: clubs.description,
    city: clubs.city,
    country: clubs.country,
    createdAt: clubs.createdAt,
    updatedAt: clubs.updatedAt
  }).from(clubs)
  .where(eq(clubs.id, clubId))
  .limit(1);

  if (result.length === 0) {
    throw createNotFoundError("Club not found");
  }

  return result[0];
}

export async function getClubBySlug(db: Db, slug: string) {
  const result = await db.select({
    id: clubs.id,
    name: clubs.name,
    slug: clubs.slug,
    description: clubs.description,
    city: clubs.city,
    country: clubs.country,
    createdAt: clubs.createdAt,
    updatedAt: clubs.updatedAt
  }).from(clubs)
  .where(eq(clubs.slug, slug))
  .limit(1);

  if (result.length === 0) {
    throw createNotFoundError("Club not found");
  }

  return result[0];
}

export async function slugExists(db: Db, slug: string): Promise<boolean> {
  return slugExistsIn(db, slug);
}

export async function createClub(db: Db, input: ClubInput, ownerUserId: string) {
  const { name, description, city, country } = input;
  const trimmedName = name.trim();
  const slug = generateSlug(name);

  if (slug === "") {
    throw new Error("name must contain valid characters");
  }

  if (await slugExistsIn(db, slug)) {
    throw new Error("A club with this slug already exists");
  }

  return await db.transaction(async (tx) => {
    const result = await tx.insert(clubs).values({
      name: trimmedName,
      slug: slug,
      description: description?.trim() || null,
      city: city?.trim() || null,
      country: country?.trim() || null
    }).returning();

    if (!result[0]) {
      throw new Error("Failed to create club");
    }

    const club = result[0];

    await tx.insert(clubMemberships).values({
      clubId: club.id,
      userId: ownerUserId,
      role: "owner"
    });

    return club;
  });
}

export async function updateClub(db: Db, clubId: string, input: ClubUpdate) {
  const { name, description, city, country } = input;

  const result = await db.update(clubs)
    .set({
      name: name?.trim(),
      description: description?.trim() || null,
      city: city?.trim() || null,
      country: country?.trim() || null,
      updatedAt: new Date()
    })
    .where(eq(clubs.id, clubId))
    .returning();

  if (result.length === 0) {
    throw createNotFoundError("Club not found");
  }

  return result[0];
}

export async function deleteClub(db: Db, clubId: string) {
  const clubResult = await db.select({ id: clubs.id, name: clubs.name }).from(clubs).where(eq(clubs.id, clubId)).limit(1);

  if (clubResult.length === 0) {
    throw createNotFoundError("Club not found");
  }

  await db.delete(clubs).where(eq(clubs.id, clubId));
}

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  age smallint check (age between 13 and 100),
  gender text check (gender in ('female', 'male', 'other')),
  height_cm numeric(5, 1) check (height_cm between 100 and 250),
  weight_kg numeric(5, 1) check (weight_kg between 30 and 300),
  goal text check (goal in ('fat_loss', 'muscle_gain', 'maintenance', 'performance')),
  profile_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_app_data (
  user_id uuid primary key references auth.users(id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.exercise_library (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  name text not null,
  category text not null default 'general',
  equipment text[] not null default '{}',
  is_builtin boolean not null default false,
  created_at timestamptz not null default now(),
  unique (user_id, name)
);

create table if not exists public.workouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  notes text not null default '',
  created_at timestamptz not null default now(),
  unique (user_id, id)
);
create index if not exists workouts_user_date_idx on public.workouts (user_id, started_at desc);

create table if not exists public.workout_exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workout_id uuid not null,
  exercise_id uuid references public.exercise_library(id) on delete set null,
  name text not null,
  position smallint not null default 0,
  unique (user_id, id),
  foreign key (user_id, workout_id) references public.workouts(user_id, id) on delete cascade
);
create index if not exists workout_exercises_workout_idx on public.workout_exercises (user_id, workout_id);

create table if not exists public.workout_sets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workout_exercise_id uuid not null,
  set_number smallint not null check (set_number > 0),
  reps smallint not null check (reps >= 0),
  external_weight_kg numeric(6, 2) not null default 0 check (external_weight_kg >= 0),
  resistance text not null default '',
  rest_seconds smallint check (rest_seconds >= 0),
  rpe numeric(3, 1) check (rpe between 1 and 10),
  completed boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (user_id, workout_exercise_id) references public.workout_exercises(user_id, id) on delete cascade
);
create index if not exists workout_sets_exercise_idx on public.workout_sets (user_id, workout_exercise_id);

create table if not exists public.progression_recommendations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  exercise_name text not null,
  recommendation jsonb not null,
  based_on_workout_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists progression_user_recent_idx on public.progression_recommendations (user_id, created_at desc);

create table if not exists public.food_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  eaten_at date not null default current_date,
  meal text not null check (meal in ('Breakfast', 'Lunch', 'Dinner', 'Snack')),
  food_name text not null,
  grams numeric(8, 2) not null check (grams > 0),
  calories numeric(9, 2) not null check (calories >= 0),
  protein_g numeric(8, 2) not null default 0 check (protein_g >= 0),
  carbs_g numeric(8, 2) not null default 0 check (carbs_g >= 0),
  fat_g numeric(8, 2) not null default 0 check (fat_g >= 0),
  source text not null default 'custom',
  created_at timestamptz not null default now()
);
create index if not exists food_entries_user_day_idx on public.food_entries (user_id, eaten_at desc);

create table if not exists public.custom_foods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  calories_per_100g numeric(9, 2) not null check (calories_per_100g >= 0),
  protein_per_100g numeric(8, 2) not null default 0 check (protein_per_100g >= 0),
  carbs_per_100g numeric(8, 2) not null default 0 check (carbs_per_100g >= 0),
  fat_per_100g numeric(8, 2) not null default 0 check (fat_per_100g >= 0),
  created_at timestamptz not null default now()
);
create index if not exists custom_foods_user_name_idx on public.custom_foods (user_id, name);

create table if not exists public.saved_meals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  items jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.meal_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_date date not null default current_date,
  name text not null default 'Meal plan',
  meals jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists meal_plans_user_date_idx on public.meal_plans (user_id, plan_date desc);

create table if not exists public.body_measurements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  measured_at date not null default current_date,
  weight_kg numeric(5, 1) check (weight_kg between 30 and 300),
  waist_cm numeric(5, 1) check (waist_cm between 30 and 250),
  other_measurements jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists body_measurements_user_date_idx on public.body_measurements (user_id, measured_at desc);

create table if not exists public.progress_photos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  storage_path text not null,
  captured_at date not null default current_date,
  notes text not null default '',
  created_at timestamptz not null default now(),
  unique (user_id, storage_path)
);

create table if not exists public.personal_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  exercise_name text not null,
  record_type text not null,
  value numeric(10, 2) not null check (value >= 0),
  unit text not null default '',
  workout_id uuid,
  achieved_at timestamptz not null default now()
);
create index if not exists personal_records_user_exercise_idx on public.personal_records (user_id, exercise_name, achieved_at desc);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('progress-photos', 'progress-photos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

alter table public.profiles enable row level security;
alter table public.user_app_data enable row level security;
alter table public.exercise_library enable row level security;
alter table public.workouts enable row level security;
alter table public.workout_exercises enable row level security;
alter table public.workout_sets enable row level security;
alter table public.progression_recommendations enable row level security;
alter table public.food_entries enable row level security;
alter table public.custom_foods enable row level security;
alter table public.saved_meals enable row level security;
alter table public.meal_plans enable row level security;
alter table public.body_measurements enable row level security;
alter table public.progress_photos enable row level security;
alter table public.personal_records enable row level security;

create policy "Profiles are private to their owner" on public.profiles for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "App data is private to its owner" on public.user_app_data for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Exercise library is readable by its owner" on public.exercise_library for select to authenticated
  using (is_builtin or user_id = (select auth.uid()));
create policy "Users manage their own exercises" on public.exercise_library for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Workouts are private to their owner" on public.workouts for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Workout exercises are private to their owner" on public.workout_exercises for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Workout sets are private to their owner" on public.workout_sets for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Recommendations are private to their owner" on public.progression_recommendations for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Food entries are private to their owner" on public.food_entries for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Custom foods are private to their owner" on public.custom_foods for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Saved meals are private to their owner" on public.saved_meals for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Meal plans are private to their owner" on public.meal_plans for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Measurements are private to their owner" on public.body_measurements for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Progress photos are private to their owner" on public.progress_photos for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Personal records are private to their owner" on public.personal_records for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "Users read photos in their private folder" on storage.objects for select to authenticated
  using (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Users upload photos to their private folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Users update photos in their private folder" on storage.objects for update to authenticated
  using (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Users delete photos in their private folder" on storage.objects for delete to authenticated
  using (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

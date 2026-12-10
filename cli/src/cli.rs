use crate::api::DEFAULT_SERVER_URL;
use crate::geo::CoordSystem;
use clap::{Args, Parser, Subcommand};
use std::path::PathBuf;

#[derive(Debug, Parser)]
#[command(
    name = "spotway",
    version,
    about = "SpotWay (标点旅行) CLI — manage trips, days, items, schedules, budgets, media, and FX rates"
)]
pub struct Cli {
    /// Output machine-readable JSON to stdout
    #[arg(long, global = true)]
    pub json: bool,

    /// SpotWay server base URL
    #[arg(
        long,
        global = true,
        env = "SPOTWAY_SERVER",
        default_value = DEFAULT_SERVER_URL
    )]
    pub server: String,

    #[command(subcommand)]
    pub command: RootCommand,
}

#[derive(Debug, Subcommand)]
pub enum RootCommand {
    /// Authenticate with SpotWay and manage authorized CLI devices
    Auth {
        #[command(subcommand)]
        command: AuthCommand,
    },
    /// View or update the current trip
    Trip {
        #[command(subcommand)]
        command: TripCommand,
    },
    /// Manage trip days (Day 1..N)
    Day {
        #[command(subcommand)]
        command: DayCommand,
    },
    /// Manage trip checklist items, backup locations, and rich-text docs
    Item {
        #[command(subcommand)]
        command: ItemCommand,
    },
    /// View daily schedules, assign/unassign items, and run schedule checks
    Schedule {
        #[command(subcommand)]
        command: ScheduleCommand,
    },
    /// View trip budget and estimated spend summary
    Budget {
        #[command(subcommand)]
        command: BudgetCommand,
    },
    /// Upload, list, resolve URLs, and download trip media assets
    Media {
        #[command(subcommand)]
        command: MediaCommand,
    },
    /// Inspect reference FX rates and convert currencies
    Fx {
        #[command(subcommand)]
        command: FxCommand,
    },
}

#[derive(Debug, Subcommand)]
pub enum AuthCommand {
    /// Sign in via browser loopback callback (PKCE S256)
    Login {
        /// Custom device name displayed on the authorization screen
        #[arg(long)]
        device_name: Option<String>,

        /// Print the authorization URL without automatically launching a browser
        #[arg(long)]
        no_browser: bool,
    },
    /// Show the currently signed-in traveler account
    #[command(visible_alias = "me")]
    Status,
    /// Revoke the current CLI token and remove local credentials
    Logout,
    /// List or revoke authorized CLI sessions
    Sessions {
        #[command(subcommand)]
        command: SessionsCommand,
    },
}

#[derive(Debug, Subcommand)]
pub enum SessionsCommand {
    /// List active CLI device sessions
    List,
    /// Revoke an authorized CLI session by ID
    Revoke {
        /// CLI session UUID
        session_id: String,
    },
}

#[derive(Debug, Subcommand)]
pub enum TripCommand {
    /// Show current trip summary
    Show,
    /// Update trip title, budget, start date, or days count
    Update {
        /// Trip title
        #[arg(long)]
        title: Option<String>,
        /// Budget currency (JPY, CNY, USD, EUR, HKD, THB, KRW)
        #[arg(long)]
        budget_currency: Option<String>,
        /// Target trip budget amount
        #[arg(long)]
        budget_amount: Option<f64>,
        /// Clear target trip budget amount
        #[arg(long)]
        clear_budget: bool,
        /// Start date in YYYY-MM-DD format
        #[arg(long)]
        start_date: Option<String>,
        /// Clear start date
        #[arg(long)]
        clear_start_date: bool,
        /// Total number of days (1..30)
        #[arg(long)]
        days_count: Option<i32>,
    },
}

#[derive(Debug, Subcommand)]
pub enum DayCommand {
    /// List all days in the current trip
    List,
    /// Append a new day to the end of the trip
    Add {
        /// Optional theme title for the new day
        #[arg(long)]
        theme: Option<String>,
    },
    /// Update a day's theme title
    Update {
        /// Day selector: 'Day 1', '1', or day UUID
        day: String,
        /// New theme title for the day
        #[arg(long)]
        theme: String,
    },
    /// Delete a day (scheduled items return to unscheduled)
    Delete {
        /// Day selector: 'Day 1', '1', or day UUID
        day: String,
    },
}

#[derive(Debug, Subcommand)]
pub enum ItemCommand {
    /// List checklist items with optional filters
    List {
        /// Filter by category: shopping, food, attraction, stay, transport
        #[arg(long)]
        category: Option<String>,
        /// Filter by scheduled day ('Day 1', '1', or day UUID)
        #[arg(long)]
        day: Option<String>,
        /// Show only unscheduled items
        #[arg(long)]
        unscheduled: bool,
        /// Substring search against item name or location
        #[arg(long)]
        search: Option<String>,
    },
    /// Show details of a single item
    Show {
        /// Item UUID (or unique prefix)
        item_id: String,
    },
    /// Create a new checklist item
    Create(Box<ItemCreateArgs>),
    /// Update an existing checklist item
    Update(Box<ItemUpdateArgs>),
    /// Delete a checklist item
    Delete {
        /// Item UUID (or unique prefix)
        item_id: String,
    },
    /// Manage backup locations (shopping and food items only)
    Backup {
        #[command(subcommand)]
        command: ItemBackupCommand,
    },
    /// Read and edit an item's block-based rich document
    Doc {
        #[command(subcommand)]
        command: ItemDocCommand,
    },
}

#[derive(Debug, Args)]
pub struct ItemCreateArgs {
    /// Item category: shopping, food, attraction, stay, transport
    #[arg(long)]
    pub category: Option<String>,
    /// Item display name
    #[arg(long)]
    pub name: Option<String>,
    /// Scheduled day ('Day 1', '1', or UUID)
    #[arg(long)]
    pub day: Option<String>,
    /// Checkout / arrival day for stay or multi-day transport
    #[arg(long)]
    pub checkout_day: Option<String>,
    /// Input coordinate system for supplied coordinates (auto-converted to WGS-84)
    #[arg(long, value_enum, default_value_t = CoordSystem::Wgs84)]
    pub coord_system: CoordSystem,
    /// Main location latitude (or origin latitude for transport)
    #[arg(long, allow_hyphen_values = true)]
    pub lat: Option<f64>,
    /// Main location longitude (or origin longitude for transport)
    #[arg(long, allow_hyphen_values = true)]
    pub lng: Option<f64>,
    /// Main location name
    #[arg(long)]
    pub location_name: Option<String>,
    /// Main location address
    #[arg(long)]
    pub address: Option<String>,
    /// Location source provider (google or amap)
    #[arg(long)]
    pub provider: Option<String>,
    /// External provider place ID
    #[arg(long)]
    pub place_id: Option<String>,
    /// Destination latitude (transport items only)
    #[arg(long, allow_hyphen_values = true)]
    pub dest_lat: Option<f64>,
    /// Destination longitude (transport items only)
    #[arg(long, allow_hyphen_values = true)]
    pub dest_lng: Option<f64>,
    /// Destination location name (transport items only)
    #[arg(long)]
    pub dest_name: Option<String>,
    /// Destination address (transport items only)
    #[arg(long)]
    pub dest_address: Option<String>,
    /// Destination provider (google or amap)
    #[arg(long)]
    pub dest_provider: Option<String>,
    /// Destination external place ID
    #[arg(long)]
    pub dest_place_id: Option<String>,
    /// Open hours slot(s): 'HH:MM-HH:MM' or '24h' (repeatable or comma-separated)
    #[arg(long)]
    pub open_slot: Vec<String>,
    /// Weekly closed days: comma-separated 0..6 or sun..sat
    #[arg(long)]
    pub closed_days: Option<String>,
    /// Hotel earliest check-in time (HH:MM)
    #[arg(long)]
    pub policy_check_in: Option<String>,
    /// Hotel latest check-out time (HH:MM)
    #[arg(long)]
    pub policy_check_out: Option<String>,
    /// Planned arrival / check-in / departure time (HH:MM)
    #[arg(long)]
    pub planned_start: Option<String>,
    /// Planned leave / check-out / arrival time (HH:MM)
    #[arg(long)]
    pub planned_end: Option<String>,
    /// Suggested duration in minutes
    #[arg(long)]
    pub duration_min: Option<i32>,
    /// Reference rating (0.5..5.0; food and stay only)
    #[arg(long)]
    pub rating: Option<f64>,
    /// Estimated spend amount
    #[arg(long)]
    pub spend_amount: Option<f64>,
    /// Estimated spend currency (defaults to trip budget currency)
    #[arg(long)]
    pub spend_currency: Option<String>,
    /// Stay pricing mode: total or nightly (stay items only)
    #[arg(long)]
    pub stay_mode: Option<String>,
    /// Comma-separated nightly room rates for stay nightly mode
    #[arg(long)]
    pub nightly_amounts: Option<String>,
    /// Reference per-capita cost amount (food and attraction only)
    #[arg(long)]
    pub per_capita_amount: Option<f64>,
    /// Reference per-capita currency
    #[arg(long)]
    pub per_capita_currency: Option<String>,
    /// Cover media UUID
    #[arg(long)]
    pub cover_media_id: Option<String>,
    /// Raw JSON payload (inline JSON string, @file.json, or '-' for stdin)
    #[arg(long)]
    pub json_input: Option<String>,
}

#[derive(Debug, Args)]
pub struct ItemUpdateArgs {
    /// Item UUID (or unique prefix)
    pub item_id: String,
    /// Updated display name
    #[arg(long)]
    pub name: Option<String>,
    /// Scheduled day ('Day 1', '1', or UUID)
    #[arg(long)]
    pub day: Option<String>,
    /// Checkout / arrival day for stay or multi-day transport
    #[arg(long)]
    pub checkout_day: Option<String>,
    /// Move item back to unscheduled
    #[arg(long)]
    pub unschedule: bool,
    /// Input coordinate system for supplied coordinates (auto-converted to WGS-84)
    #[arg(long, value_enum, default_value_t = CoordSystem::Wgs84)]
    pub coord_system: CoordSystem,
    /// Main location latitude
    #[arg(long, allow_hyphen_values = true)]
    pub lat: Option<f64>,
    /// Main location longitude
    #[arg(long, allow_hyphen_values = true)]
    pub lng: Option<f64>,
    /// Main location name
    #[arg(long)]
    pub location_name: Option<String>,
    /// Main location address
    #[arg(long)]
    pub address: Option<String>,
    /// Location source provider (google or amap)
    #[arg(long)]
    pub provider: Option<String>,
    /// External provider place ID
    #[arg(long)]
    pub place_id: Option<String>,
    /// Clear main location
    #[arg(long)]
    pub clear_location: bool,
    /// Destination latitude (transport items only)
    #[arg(long, allow_hyphen_values = true)]
    pub dest_lat: Option<f64>,
    /// Destination longitude (transport items only)
    #[arg(long, allow_hyphen_values = true)]
    pub dest_lng: Option<f64>,
    /// Destination name
    #[arg(long)]
    pub dest_name: Option<String>,
    /// Destination address
    #[arg(long)]
    pub dest_address: Option<String>,
    /// Destination provider
    #[arg(long)]
    pub dest_provider: Option<String>,
    /// Destination place ID
    #[arg(long)]
    pub dest_place_id: Option<String>,
    /// Clear destination location
    #[arg(long)]
    pub clear_dest_location: bool,
    /// Replace open hours slot(s): 'HH:MM-HH:MM' or '24h'
    #[arg(long)]
    pub open_slot: Vec<String>,
    /// Replace closed days: comma-separated 0..6 or sun..sat
    #[arg(long)]
    pub closed_days: Option<String>,
    /// Hotel earliest check-in time (HH:MM)
    #[arg(long)]
    pub policy_check_in: Option<String>,
    /// Hotel latest check-out time (HH:MM)
    #[arg(long)]
    pub policy_check_out: Option<String>,
    /// Planned arrival / check-in / departure time (HH:MM)
    #[arg(long)]
    pub planned_start: Option<String>,
    /// Planned leave / check-out / arrival time (HH:MM)
    #[arg(long)]
    pub planned_end: Option<String>,
    /// Suggested duration in minutes
    #[arg(long)]
    pub duration_min: Option<i32>,
    /// Reference rating (0.5..5.0)
    #[arg(long)]
    pub rating: Option<f64>,
    /// Clear rating
    #[arg(long)]
    pub clear_rating: bool,
    /// Estimated spend amount
    #[arg(long)]
    pub spend_amount: Option<f64>,
    /// Estimated spend currency
    #[arg(long)]
    pub spend_currency: Option<String>,
    /// Stay pricing mode: total or nightly
    #[arg(long)]
    pub stay_mode: Option<String>,
    /// Comma-separated nightly room rates
    #[arg(long)]
    pub nightly_amounts: Option<String>,
    /// Clear estimated spend
    #[arg(long)]
    pub clear_spend: bool,
    /// Reference per-capita cost amount
    #[arg(long)]
    pub per_capita_amount: Option<f64>,
    /// Reference per-capita currency
    #[arg(long)]
    pub per_capita_currency: Option<String>,
    /// Clear per-capita cost
    #[arg(long)]
    pub clear_per_capita: bool,
    /// Cover media UUID
    #[arg(long)]
    pub cover_media_id: Option<String>,
    /// Clear cover media
    #[arg(long)]
    pub clear_cover: bool,
    /// Raw JSON patch payload (inline JSON string, @file.json, or '-' for stdin)
    #[arg(long)]
    pub json_input: Option<String>,
}

#[derive(Debug, Subcommand)]
pub enum ItemBackupCommand {
    /// Add a backup location to a shopping or food item
    Add(BackupAddArgs),
    /// Remove a backup location by backup ID or 1-based index
    Remove {
        /// Item UUID (or unique prefix)
        item_id: String,
        /// Backup ID (e.g. bk_...) or 1-based index
        backup_id: String,
    },
    /// Swap a backup location with the item's main location (including open hours, closed days, and rating)
    Swap {
        /// Item UUID (or unique prefix)
        item_id: String,
        /// Backup ID (e.g. bk_...) or 1-based index
        backup_id: String,
    },
}

#[derive(Debug, Args)]
pub struct BackupAddArgs {
    /// Item UUID (or unique prefix)
    pub item_id: String,
    /// Backup location name
    #[arg(long)]
    pub name: String,
    /// Backup location address
    #[arg(long)]
    pub address: Option<String>,
    /// Latitude
    #[arg(long, allow_hyphen_values = true)]
    pub lat: f64,
    /// Longitude
    #[arg(long, allow_hyphen_values = true)]
    pub lng: f64,
    /// Input coordinate system (auto-converted to WGS-84)
    #[arg(long, value_enum, default_value_t = CoordSystem::Wgs84)]
    pub coord_system: CoordSystem,
    /// Location source provider (google or amap)
    #[arg(long)]
    pub provider: Option<String>,
    /// External provider place ID
    #[arg(long)]
    pub place_id: Option<String>,
    /// Open hours slot(s): 'HH:MM-HH:MM' or '24h'
    #[arg(long)]
    pub open_slot: Vec<String>,
    /// Weekly closed days: comma-separated 0..6 or sun..sat
    #[arg(long)]
    pub closed_days: Option<String>,
    /// Reference rating (food items only)
    #[arg(long)]
    pub rating: Option<f64>,
}

#[derive(Debug, Subcommand)]
pub enum ItemDocCommand {
    /// Show an item's rich-text document blocks
    Show {
        /// Item UUID (or unique prefix)
        item_id: String,
    },
    /// Replace an item's rich-text document blocks
    Set {
        /// Item UUID (or unique prefix)
        item_id: String,
        /// JSON array of DocBlock objects (inline JSON, @file.json, or '-')
        #[arg(long)]
        blocks_json: Option<String>,
        /// Markdown-like plain text converted into blocks (inline, @file.md, or '-')
        #[arg(long)]
        text: Option<String>,
    },
    /// Append a single block to an item's document
    Append(DocAppendArgs),
    /// Toggle a todo block's checked state by block ID or 1-based todo index
    ToggleTodo {
        /// Item UUID (or unique prefix)
        item_id: String,
        /// Todo block ID or 1-based todo index
        block: String,
    },
}

#[derive(Debug, Args)]
pub struct DocAppendArgs {
    /// Item UUID (or unique prefix)
    pub item_id: String,
    /// Block type: paragraph, heading, bullet, numbered, todo, quote, callout, divider, image
    #[arg(long = "type")]
    pub block_type: String,
    /// Text content for textual blocks
    #[arg(long)]
    pub text: Option<String>,
    /// Heading level 1..6 (for heading blocks)
    #[arg(long)]
    pub level: Option<u8>,
    /// Initial checked state (for todo blocks)
    #[arg(long)]
    pub checked: bool,
    /// Callout icon: lightbulb, info, alert, sparkles, pin, tag
    #[arg(long)]
    pub icon: Option<String>,
    /// Media UUID (for image blocks)
    #[arg(long)]
    pub image_id: Option<String>,
    /// Image caption (for image blocks)
    #[arg(long)]
    pub caption: Option<String>,
}

#[derive(Debug, Subcommand)]
pub enum ScheduleCommand {
    /// Show projected daily schedule timeline (all days or one day)
    Show {
        /// Optional day selector ('Day 1', '1', or day UUID)
        #[arg(long)]
        day: Option<String>,
    },
    /// Assign one or more items to a day (supports checkout day and planned times for a single item)
    Assign {
        /// Target day selector ('Day 1', '1', or day UUID)
        day: String,
        /// One or more item UUIDs (or unique prefixes)
        #[arg(required = true)]
        item_ids: Vec<String>,
        /// Optional checkout / arrival day for a single stay or multi-day transport item
        #[arg(long)]
        checkout_day: Option<String>,
        /// Optional planned start / check-in / departure time (HH:MM) for a single item
        #[arg(long)]
        planned_start: Option<String>,
        /// Optional planned end / check-out / arrival time (HH:MM) for a single item
        #[arg(long)]
        planned_end: Option<String>,
    },
    /// Move one or more items back to unscheduled
    Unassign {
        /// One or more item UUIDs (or unique prefixes)
        #[arg(required = true)]
        item_ids: Vec<String>,
    },
    /// Check scheduled days for all 6 single-stop anomalies and cross-timezone time conflicts
    Check {
        /// Optional day selector ('Day 1', '1', or day UUID)
        #[arg(long)]
        day: Option<String>,
    },
}

#[derive(Debug, Subcommand)]
pub enum BudgetCommand {
    /// Summarize estimated spend of scheduled items with multi-currency FX conversion
    Summary {
        /// Display currency override (JPY, CNY, USD, EUR, HKD, THB, KRW)
        #[arg(long)]
        currency: Option<String>,
    },
}

#[derive(Debug, Subcommand)]
pub enum MediaCommand {
    /// Upload an image file (max 10 MiB)
    Upload {
        /// Path to the local image file
        file: PathBuf,
    },
    /// List media assets in the current trip and where they are referenced
    List,
    /// Resolve a short-lived presigned download URL for a media asset
    Url {
        /// Media UUID
        media_id: String,
    },
    /// Download a media asset via presigned URL (without sending Authorization to object storage)
    Download {
        /// Media UUID
        media_id: String,
        /// Local output file path
        #[arg(short, long)]
        output: PathBuf,
    },
}

#[derive(Debug, Subcommand)]
pub enum FxCommand {
    /// Show reference exchange rates to CNY
    Rates,
    /// Convert an amount between two currencies using reference rates
    Convert {
        /// Amount to convert
        amount: f64,
        /// Source currency code (e.g. JPY)
        #[arg(long)]
        from: String,
        /// Target currency code (e.g. CNY)
        #[arg(long)]
        to: String,
    },
}

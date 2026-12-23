using System;
using Core.Tile;
using Unity.Pipeline.Commands;
using UnityEditor;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Core.World.Editor
{
    /// <summary>Dev-only Play mode commands for positioning the player and triggering jumps during visual/physics debugging.</summary>
    public static class PlayerMovementCommands
    {
        [CliCommand("teleport_player", "Teleport the player to world (x, y) in the running game and refresh terrain support", MainThreadRequired = true)]
        public static object TeleportPlayer(
            [CliArg("x", "Target world X position", Required = true)] float x,
            [CliArg("y", "Target world Y position", Required = true)] float y)
        {
            var movement = RequirePlayerMovement();
            movement.transform.position = new Vector3(x, y, movement.transform.position.z);
            movement.RefreshPhysicalSupport();
            return Snapshot(movement);
        }

        [CliCommand("move_player", "Move the player by (dx, dy) tiles in the running game and refresh terrain support", MainThreadRequired = true)]
        public static object MovePlayer(
            [CliArg("dx", "Offset along X in tiles", Required = true)] float dx,
            [CliArg("dy", "Offset along Y in tiles", Required = true)] float dy)
        {
            var movement = RequirePlayerMovement();
            var pos = movement.transform.position;
            movement.transform.position = new Vector3(pos.x + dx, pos.y + dy, pos.z);
            movement.RefreshPhysicalSupport();
            return Snapshot(movement);
        }

        [CliCommand("teleport_to_highest", "Teleport the player to the highest non-sea tile in the current map and refresh terrain support", MainThreadRequired = true)]
        public static object TeleportToHighest()
        {
            var movement = RequirePlayerMovement();
            var maps = Object.FindFirstObjectByType<MapManager>();
            if (!maps || !maps.CurrentMap) throw new InvalidOperationException("No location map is loaded.");
            var map = maps.CurrentMap;
            if (!map.HasRelief) throw new InvalidOperationException($"Map '{map.MapName}' has no relief levels.");

            var levels = map.ReliefLevels;
            var bestLevel = int.MinValue;
            var bestX = 0;
            var bestY = 0;
            for (var y = 0; y < map.Height; y++)
            for (var x = 0; x < map.Width; x++)
            {
                var level = levels[y * map.Width + x];
                if (level <= 0) continue;
                if (level > bestLevel)
                {
                    bestLevel = level;
                    bestX = x;
                    bestY = y;
                }
            }
            if (bestLevel == int.MinValue) throw new InvalidOperationException($"Map '{map.MapName}' has no land tiles.");

            var origin = MapManager.TileVisualOffset;
            movement.transform.position = new Vector3(origin.x + bestX + 0.5f, origin.y + bestY + 0.5f, movement.transform.position.z);
            movement.RefreshPhysicalSupport();
            var snap = Snapshot(movement);
            return new { tileX = bestX, tileY = bestY, level = bestLevel, player = snap };
        }

        [CliCommand("player_jump", "Request a jump from the player in the running game", MainThreadRequired = true)]
        public static object PlayerJump()
        {
            var movement = RequirePlayerMovement();
            movement.RequestJump();
            return Snapshot(movement);
        }

        private static TerrainMovement RequirePlayerMovement()
        {
            if (!EditorApplication.isPlaying)
                throw new InvalidOperationException("Start the game in Play mode before using player movement commands.");
            var player = GameObject.FindWithTag("Player");
            if (!player) throw new InvalidOperationException("No active GameObject with tag 'Player' was found.");
            var movement = player.GetComponent<TerrainMovement>();
            if (!movement) throw new InvalidOperationException("Player does not have a TerrainMovement component.");
            return movement;
        }

        private static object Snapshot(TerrainMovement movement) => new
        {
            x = movement.transform.position.x,
            y = movement.transform.position.y,
            z = movement.transform.position.z,
            onGround = movement.OnGround,
            inAir = movement.Upright && movement.Upright.InAir,
            physicalHeight = movement.Upright ? movement.Upright.PhysicalHeight : null,
            airMove = movement.CurrentAirMove?.ToString(),
        };
    }
}

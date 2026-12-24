using Core.Catalogs;
using System;
using System.Collections;
using System.IO;
using System.Linq;
using Core;
using Core.Common.Editor;
using Core.Game;
using Core.Location;
using Animancer;
using NUnit.Framework;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.LowLevel;
using UnityEngine.TestTools;
using UnityEngine.UIElements;
using SessionState = UnityEditor.SessionState;

namespace UI.MainMenu.Editor
{
    /// <summary>Plays the real menu scene: starting a new game, and listing and deleting saves.</summary>
    public sealed class MainMenuPlayTests
    {
        private const string MenuScene = "Assets/Scenes/MainMenu.unity";
        private const string SlotsKey = "MainMenuPlayTests.Slots";
        private const string NameKey = "MainMenuPlayTests.Name";

        [UnityTest]
        public IEnumerator StartingANewGameFromTheMenuEntersTheGameAtHome()
        {
            SessionState.EraseString(SlotsKey);
            var saveName = "Menu test " + Guid.NewGuid().ToString("N");
            SessionState.SetString(NameKey, saveName);
            EditorSceneManager.OpenScene(MenuScene, OpenSceneMode.Single);
            yield return new EnterPlayMode();
            for (var i = 0; i < 10; i++) yield return null;

            var root = Root();
            yield return Click(root.Q<Button>("newGameButton"));
            var start = root.Q<Button>("startButton");
            Assert.That(start.enabledSelf, Is.False, "A save needs a name.");
            root.Q<TextField>("saveNameField").value = SessionState.GetString(NameKey, "");
            Assert.That(start.enabledSelf, Is.True);
            yield return Click(start);

            var deadline = Time.realtimeSinceStartup + 60f;
            while (!LiveGame.Get<LevelManager>().SceneReady)
            {
                Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadline), "The game must start after the menu.");
                yield return null;
            }

            var game = LiveGame.Get<GameStateManager>();
            SessionState.SetString(SlotsKey, game.CurrentSlot ?? "");
            Assert.That(game.CurrentSlot, Is.Not.Null);
            Assert.That(LiveGame.Get<GameState>().Data.saveName, Is.EqualTo(SessionState.GetString(NameKey, "")));
            Assert.That(LiveGame.Get<LevelManager>().CurrentLocationData.Id,
                Is.EqualTo(LiveGame.Get<PlayerStateManager>().StartingHomeLocation.Id));

            var player = LiveGame.Get<CharacterManager>().MainCharacter;
            Assert.That(player.CurrentlyHeldItem, Is.TypeOf<Core.Items.SwordItem>());
            Assert.That(player.CurrentlyHeldItem.Id, Is.EqualTo("base:starter_sword"));
            Assert.That(player.MainInventory.Count(player.CurrentlyHeldItem), Is.EqualTo(1));

            var gamepad = InputSystem.AddDevice<Gamepad>();
            try
            {
                var input = LiveGame.Get<Input.InputManager>().GetComponent<PlayerInput>();
                input.SwitchCurrentControlScheme("Gamepad", gamepad);
                yield return null;
                var animator = player.GetComponentInChildren<NamedAnimancerComponent>();
                var stamina = player.Stamina.CurrentStamina;
                var barrel = UnityEngine.Object.FindAnyObjectByType<Character.SwordPracticeTarget>();
                Assert.That(barrel, Is.Not.Null, "The starting room has a practice barrel.");
                var feet = (Vector2)barrel.transform.position + Vector2.right * 0.72f;
                player.PlaceWithinRoot(player.transform, player.RootPositionForFeet(feet));
                Physics2D.SyncTransforms();
                player.Orientation.ForceDirection(Vector2.left);
                InputSystem.QueueStateEvent(gamepad, new GamepadState().WithButton(GamepadButton.West));
                yield return null;
                yield return null;
                Assert.That(LiveGame.Get<Input.InputManager>().PerformPrimaryActionHeld, Is.True,
                    "The gamepad press must reach the gameplay input map.");
                Assert.That(animator.States.Current.Clip.name, Is.EqualTo("Slash_L"),
                    $"World input allowed: {LiveGame.Get<Core.Context.PlayerInteractionContext>().CurrentSnapshot.CanInteractWithWorld}. " +
                    $"Pointer over UI: {UnityEngine.EventSystems.EventSystem.current.IsPointerOverGameObject()}.");
                Assert.That(player.Stamina.CurrentStamina, Is.EqualTo(stamina));
                Assert.That(player.IsControlBlocked, Is.False);

                var firstSwing = animator.States.Current;
                InputSystem.QueueStateEvent(gamepad, new GamepadState());
                var deadlineForSwing = Time.realtimeSinceStartup + 3f;
                while (!barrel.IsReacting)
                {
                    Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadlineForSwing), "A swing in range should hit the barrel.");
                    yield return null;
                }
                Assert.That(firstSwing.Speed, Is.Zero, "Contact briefly pauses the slash animation.");
                Assert.That(player.PerformPrimaryAction.SwordMovementFactor, Is.LessThan(1f));

                player.Orientation.ForceDirection(Vector2.right);
                while (firstSwing.NormalizedTime < 0.75f)
                {
                    Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadlineForSwing));
                    yield return null;
                }
                InputSystem.QueueStateEvent(gamepad, new GamepadState().WithButton(GamepadButton.West));
                while (animator.States.Current.Clip.name != "Slash_R")
                {
                    Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadlineForSwing), "The recovery press should start a new slash.");
                    yield return null;
                }
                var followUp = animator.States.Current;
                while (animator.States.Current == followUp)
                {
                    Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadlineForSwing));
                    Assert.That(followUp.Speed, Is.GreaterThan(0f), "Swinging away from the barrel should whiff without a contact pause.");
                    yield return null;
                }
                Assert.That(player.Stamina.CurrentStamina, Is.EqualTo(stamina));
            }
            finally { InputSystem.RemoveDevice(gamepad); }
        }

        [UnityTest]
        public IEnumerator RoadBanditReturnsToItsSpawnWhenThePlayerEscapes()
        {
            SessionState.EraseString(SlotsKey);
            EditorSceneManager.OpenScene(MenuScene, OpenSceneMode.Single);
            yield return new EnterPlayMode();
            for (var i = 0; i < 10; i++) yield return null;
            yield return StartNewGame(Root(), "Bandit return test " + Guid.NewGuid().ToString("N"));
            var level = LiveGame.Get<LevelManager>();
            Assert.That(level.LoadLocation(level.GetLocationDataById("base:map-1"), "anchor-1776461296590", Vector2.right), Is.True);
            var deadline = Time.realtimeSinceStartup + 30f;
            while (level.CurrentLocationData.Id != "base:map-1" || !level.SceneReady)
            {
                Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadline));
                yield return null;
            }
            var enemy = UnityEngine.Object.FindAnyObjectByType<Character.MeleeEnemy>();
            var player = LiveGame.Get<CharacterManager>().MainCharacter;
            yield return null;
            var spawn = enemy.SpawnFeet;
            PlaceNearEnemy(player, enemy, Vector2.right * 2f);
            while (Vector2.Distance(enemy.Character.PlacementFeet, spawn) < 0.45f)
            {
                Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadline), "Bandit should pursue the player.");
                yield return null;
            }
            PlaceNearEnemy(player, enemy, Vector2.right * 8f);
            while (!enemy.IsReturning)
            {
                Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadline), "Bandit should begin returning.");
                yield return null;
            }
            var gamepad = InputSystem.AddDevice<Gamepad>();
            try
            {
                LiveGame.Get<Input.InputManager>().GetComponent<PlayerInput>().SwitchCurrentControlScheme("Gamepad", gamepad);
                PlaceNearEnemy(player, enemy, Vector2.right * 0.65f);
                player.Orientation.ForceDirection(Vector2.left);
                yield return null;
                var before = enemy.Character.Health.CurrentHealth;
                InputSystem.QueueStateEvent(gamepad, new GamepadState().WithButton(GamepadButton.West));
                while (enemy.Character.Health.CurrentHealth == before)
                {
                    Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadline), "The sword must hit the returning bandit.");
                    yield return null;
                }
                InputSystem.QueueStateEvent(gamepad, new GamepadState());
                while (!enemy.IsWindingUp)
                {
                    Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadline), "The hit bandit should attack again.");
                    yield return null;
                }
                Assert.That(enemy.IsReturning, Is.False);
            }
            finally { InputSystem.RemoveDevice(gamepad); }
            PlaceNearEnemy(player, enemy, Vector2.right * 8f);
            while (Vector2.Distance(enemy.Character.PlacementFeet, spawn) > 0.15f || enemy.IsReturning)
            {
                Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadline), "Bandit should walk back to its spawn.");
                yield return null;
            }
            Assert.That(enemy.Character.MovementState, Is.EqualTo(Character.MovementState.Idle));
        }

        [UnityTest]
        public IEnumerator RoadBanditCanHitThePlayerAndBeDefeatedWithTheStarterSword()
        {
            SessionState.EraseString(SlotsKey);
            EditorSceneManager.OpenScene(MenuScene, OpenSceneMode.Single);
            yield return new EnterPlayMode();
            for (var i = 0; i < 10; i++) yield return null;
            yield return StartNewGame(Root(), "Road bandit test " + Guid.NewGuid().ToString("N"));

            var level = LiveGame.Get<LevelManager>();
            Assert.That(level.LoadLocation(level.GetLocationDataById("base:map-1"), "anchor-1776461296590", Vector2.right), Is.True);
            var deadline = Time.realtimeSinceStartup + 30f;
            while (level.CurrentLocationData.Id != "base:map-1" || !level.SceneReady)
            {
                Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadline), "The road must finish loading.");
                yield return null;
            }

            var enemy = UnityEngine.Object.FindAnyObjectByType<Character.MeleeEnemy>();
            Assert.That(enemy, Is.Not.Null, "The road has an authored bandit.");
            var player = LiveGame.Get<CharacterManager>().MainCharacter;
            PlaceNearEnemy(player, enemy, new Vector2(1.12f, 1.12f));
            var playerHealth = player.Health.CurrentHealth;
            while (!enemy.IsWindingUp)
            {
                Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadline), "The bandit must approach and wind up.");
                yield return null;
            }
            Assert.That(player.Health.CurrentHealth, Is.EqualTo(playerHealth), "Windup gives the player time to react.");
            while (player.Health.CurrentHealth == playerHealth)
            {
                Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadline), "Staying in front of the bandit should take damage.");
                yield return null;
            }

            var gamepad = InputSystem.AddDevice<Gamepad>();
            try
            {
                LiveGame.Get<Input.InputManager>().GetComponent<PlayerInput>().SwitchCurrentControlScheme("Gamepad", gamepad);
                var animator = player.GetComponentInChildren<NamedAnimancerComponent>();
                var stamina = player.Stamina.CurrentStamina;
                var enemyAgent = enemy.GetComponent<Unity.Behavior.BehaviorGraphAgent>();
                Assert.That(enemyAgent.Graph.IsRunning, Is.True);
                PlaceNearEnemy(player, enemy, Vector2.right * 0.7f);
                while (!enemy.IsWindingUp)
                {
                    Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadline), "The bandit must attack again after recovery.");
                    yield return null;
                }
                for (var strike = 0; strike < 3; strike++)
                {
                    yield return null;
                    PlaceNearEnemy(player, enemy, Vector2.right * 0.7f);
                    player.Orientation.ForceDirection(Vector2.left);
                    var before = enemy.Character.Health.CurrentHealth;
                    InputSystem.QueueStateEvent(gamepad, new GamepadState().WithButton(GamepadButton.West));
                    while (enemy.Character.Health.CurrentHealth == before)
                    {
                        Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadline), "The sword must damage the bandit's body.");
                        yield return null;
                    }
                    Assert.That(enemy.IsWindingUp, Is.False, "A sword hit interrupts the graph's windup.");
                    InputSystem.QueueStateEvent(gamepad, new GamepadState());
                    while (animator.States.Current.Clip.name == "Slash_L")
                    {
                        Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadline));
                        yield return null;
                    }
                }
                Assert.That(enemy.Character.Health.IsDead, Is.True);
                Assert.That(enemyAgent.Graph.IsRunning, Is.False);
                Assert.That(player.Stamina.CurrentStamina, Is.EqualTo(stamina));
            }
            finally { InputSystem.RemoveDevice(gamepad); }
        }

        private static void PlaceNearEnemy(Character.MainCharacter player, Character.MeleeEnemy enemy, Vector2 offset)
        {
            var feet = enemy.Character.PlacementFeet + offset;
            player.PlaceWithinRoot(player.transform, player.RootPositionForFeet(feet));
            Physics.SyncTransforms();
        }

        [UnityTest]
        public IEnumerator BothBakedHadesIslandsSpawnABanditReachableFromTheLanding()
        {
            SessionState.EraseString(SlotsKey);
            EditorSceneManager.OpenScene(MenuScene, OpenSceneMode.Single);
            yield return new EnterPlayMode();
            for (var i = 0; i < 10; i++) yield return null;
            yield return StartNewGame(Root(), "Hades bandit test " + Guid.NewGuid().ToString("N"));

            var level = LiveGame.Get<LevelManager>();
            var maps = LiveGame.Get<Core.Tile.MapManager>();
            foreach (var id in new[] { "base:hades_test", "base:test_island" })
            {
                Assert.That(level.LoadLocation(level.GetLocationDataById(id), "landing-0", Vector2.up), Is.True);
                var deadline = Time.realtimeSinceStartup + 30f;
                while (level.CurrentLocationData.Id != id || !level.SceneReady)
                {
                    Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadline), $"{id} must finish loading.");
                    yield return null;
                }

                var enemy = UnityEngine.Object.FindAnyObjectByType<Character.MeleeEnemy>();
                Assert.That(enemy, Is.Not.Null, $"{id} must spawn an enemy.");
                Assert.That(enemy.Character.PhysicalTerrain, Is.Not.Null, $"The enemy on {id} must stand on the terrain.");
                var player = LiveGame.Get<CharacterManager>().MainCharacter;
                var route = Character.NavigationPlan.Create(player, enemy.Character.PlacementFeet, maps);
                Assert.That(route.Found, Is.True, $"The enemy on {id} must be walkable from the landing. {route.Error}");
            }
        }

        [UnityTest]
        public IEnumerator ReturningToTheMenuFromTheGameAllowsStartingAgain()
        {
            SessionState.EraseString(SlotsKey);
            EditorSceneManager.OpenScene(MenuScene, OpenSceneMode.Single);
            yield return new EnterPlayMode();
            for (var i = 0; i < 10; i++) yield return null;

            yield return StartNewGame(Root(), "Menu return " + Guid.NewGuid().ToString("N"));
            var level = LiveGame.Get<LevelManager>();

            var inventory = UnityEngine.Object.FindFirstObjectByType<InventoryScreen.UrInventoryUIDocumentPresenter>();
            inventory.OpenInventory();
            yield return null;
            Assert.That(inventory.Menu.SelectPage("settings"), Is.True);
            var gameRoot = inventory.GetComponent<UIDocument>().rootVisualElement;
            Assert.That(gameRoot.Q<Slider>("masterVolume"), Is.Not.Null, "The game menu has the volume sliders.");
            yield return Click(gameRoot.Q<Button>("returnToMenuButton"));
            Assert.That(level.SceneReady, Is.True, "Leaving the game asks for confirmation first.");
            yield return Click(gameRoot.Q<Button>("leaveGameButton"));

            var deadline = Time.realtimeSinceStartup + 60f;
            while (level.SceneReady || UnityEngine.Object.FindFirstObjectByType<MainMenu>() == null)
            {
                Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadline), "The menu must come back.");
                yield return null;
            }
            for (var i = 0; i < 10; i++) yield return null;
            Assert.That(LiveGame.Get<CharacterManager>().MainCharacter, Is.Null, "The old player is gone.");

            yield return StartNewGame(Root(), "Menu again " + Guid.NewGuid().ToString("N"));
            Assert.That(LiveGame.Get<LevelManager>().SceneReady, Is.True);
        }

        // Starts a new game from the title screen and waits until its location is ready.
        private static IEnumerator StartNewGame(VisualElement root, string saveName)
        {
            yield return Click(root.Q<Button>("newGameButton"));
            root.Q<TextField>("saveNameField").value = saveName;
            yield return Click(root.Q<Button>("startButton"));
            var deadline = Time.realtimeSinceStartup + 60f;
            while (!LiveGame.Get<LevelManager>().SceneReady)
            {
                Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadline), "The game must start after the menu.");
                yield return null;
            }
            SessionState.SetString(SlotsKey, SessionState.GetString(SlotsKey, "") + ";" + LiveGame.Get<GameStateManager>().CurrentSlot);
        }

        [UnityTest]
        public IEnumerator TheLoadListShowsEverySlotAndDeletesAfterConfirming()
        {
            var saves = new GameSaveService(Resources.Load<DefinitionCatalog>(DefinitionCatalog.ResourceName));
            var good = "test-" + Guid.NewGuid().ToString("N");
            var broken = "test-" + Guid.NewGuid().ToString("N");
            SessionState.SetString(SlotsKey, good + ";" + broken);
            var data = new GameSaveData { saveName = "Readable " + good };
            data.time.initialized = true;
            data.time.daysSinceStart = 2;
            data.time.dayOfSeason = 2;
            data.player.Home = new PlayerHomeState("test:home", "test-bed");
            data.session.LocationId = "test:farm";
            saves.Save(good, data);
            File.WriteAllText(GameSaveService.GetSavePath(broken), "not a save");

            EditorSceneManager.OpenScene(MenuScene, OpenSceneMode.Single);
            yield return new EnterPlayMode();
            yield return null;

            var root = Root();
            yield return Click(root.Q<Button>("loadGameButton"));
            var goodRow = Row(root, "Readable " + good);
            var brokenRow = Row(root, broken);
            Assert.That(goodRow.Query<Button>().ToList().Select(b => b.text), Is.EqualTo(new[] { "Load", "Delete" }));
            Assert.That(brokenRow.Query<Button>().ToList().Select(b => b.text), Is.EqualTo(new[] { "Delete" }),
                "An unreadable save can only be deleted.");

            yield return Click(brokenRow.Query<Button>().ToList().Single());
            Assert.That(File.Exists(GameSaveService.GetSavePath(broken)), Is.True, "Delete asks for confirmation first.");
            var choices = brokenRow.Query<Button>().ToList();
            Assert.That(choices.Select(b => b.text), Is.EqualTo(new[] { "Delete", "Keep" }));
            yield return Click(choices[1]);
            Assert.That(File.Exists(GameSaveService.GetSavePath(broken)), Is.True);

            yield return Click(brokenRow.Query<Button>().ToList().Single());
            yield return Click(brokenRow.Query<Button>().ToList()[0]);
            Assert.That(File.Exists(GameSaveService.GetSavePath(broken)), Is.False);
            Assert.That(root.Query<Label>(className: "main-menu-slot-name").ToList().Select(l => l.text),
                Does.Not.Contain(broken));
            yield return null;
        }

        [UnityTest]
        public IEnumerator SettingsVolumeChangesApplyAndAreSavedWhenLeaving()
        {
            EditorSceneManager.OpenScene(MenuScene, OpenSceneMode.Single);
            yield return new EnterPlayMode();
            yield return null;

            var sound = MoreMountains.Tools.MMSoundManager.Current;
            var original = sound.settingsSo.Settings.MusicVolume;
            var root = Root();
            yield return Click(root.Q<Button>("settingsButton"));
            var slider = root.Q<Slider>("musicVolume");
            Assert.That(slider.value, Is.EqualTo(original).Within(0.01f), "The slider shows the current volume.");

            slider.value = 0.35f;
            Assert.That(sound.settingsSo.Settings.MusicVolume, Is.EqualTo(0.35f).Within(0.001f));
            yield return Click(root.Q<Button>("settingsBackButton"));

            var saved = (MoreMountains.Tools.MMSoundManagerSettings)MoreMountains.Tools.MMSaveLoadManager.Load(
                typeof(MoreMountains.Tools.MMSoundManagerSettings), "mmsound.settings", "MMSoundManager/");
            Assert.That(saved.MusicVolume, Is.EqualTo(0.35f).Within(0.001f), "Leaving the screen saves the settings.");

            sound.SetVolumeMusic(original);
            sound.SaveSettings();
        }

        private static VisualElement Root() => UnityEngine.Object.FindFirstObjectByType<MainMenu>().GetComponent<UIDocument>().rootVisualElement;

        private static VisualElement Row(VisualElement root, string name) =>
            root.Query<VisualElement>(className: "main-menu-slot")
                .Where(row => row.Q<Label>(className: "main-menu-slot-name").text == name).First();

        // A keyboard submit fires the button after a short delay, so the caller waits for it.
        private static IEnumerator Click(Button button)
        {
            using (var submit = NavigationSubmitEvent.GetPooled())
            {
                submit.target = button;
                button.SendEvent(submit);
            }
            yield return new WaitForSecondsRealtime(0.3f);
        }

        [UnityTearDown]
        public IEnumerator LeavePlayModeAndDeleteTheSlots()
        {
            if (Application.isPlaying) yield return new ExitPlayMode();
            var slots = SessionState.GetString(SlotsKey, "").Split(';', StringSplitOptions.RemoveEmptyEntries);
            foreach (var slot in slots)
            {
                var path = GameSaveService.GetSavePath(slot);
                foreach (var file in new[] { path, path + ".bak", path.Replace(".json", ".meta.json") })
                    File.Delete(file);
            }
            SessionState.EraseString(SlotsKey);
            SessionState.EraseString(NameKey);
        }
    }
}

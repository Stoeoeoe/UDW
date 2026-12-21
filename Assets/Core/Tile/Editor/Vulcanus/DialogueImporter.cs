using Core.Catalogs;
using System;
using System.Linq;
using Core.Dialogue.Vulcanus;
using UnityEditor;
using UnityEditor.AssetImporters;
using UnityEngine;

namespace Core.Tile.Editor.Vulcanus
{
    /// <summary>Imports *.dialogue.json into a <see cref="VulcanusDialogueAsset"/>.</summary>
    internal static class DialogueImporter
    {
        private const string Extension = ".dialogue.json";

        public static void ImportDialogue(AssetImportContext ctx) =>
            VulcanusJson.Import<VulcanusDialogueAsset>(ctx, "dialogue", definition => definition.Id);

        /// <summary>Before play/build: every dialogue imported, and jumps into other dialogues reach enabled ones.</summary>
        internal static void ValidateSources()
        {
            foreach (var path in AssetDatabase.GetAllAssetPaths())
                if (path.StartsWith("Assets/", StringComparison.Ordinal) && path.EndsWith(Extension, StringComparison.OrdinalIgnoreCase) &&
                    !AssetDatabase.LoadAssetAtPath<VulcanusDialogueAsset>(path))
                    throw new InvalidOperationException($"{path}: requires a successful dialogue import before play/build.");
            var catalog = Resources.Load<DefinitionCatalog>(DefinitionCatalog.ResourceName);
            foreach (var dialogue in catalog.All<VulcanusDialogueAsset>())
            foreach (var jump in dialogue.Nodes.OfType<VulcanusDialogueJumpNode>().Where(jump => !string.IsNullOrEmpty(jump.TargetDialogueId)))
            {
                var target = catalog.Get<VulcanusDialogueAsset>(jump.TargetDialogueId)
                    ?? throw new InvalidOperationException($"Dialogue '{dialogue.Id}', jump '{jump.Id}' requires enabled dialogue '{jump.TargetDialogueId}'.");
                if (!target.TryGetNode(jump.TargetNodeId, out _))
                    throw new InvalidOperationException($"Dialogue '{dialogue.Id}', jump '{jump.Id}' references missing node '{jump.TargetNodeId}' in '{jump.TargetDialogueId}'.");
            }
        }
    }
}

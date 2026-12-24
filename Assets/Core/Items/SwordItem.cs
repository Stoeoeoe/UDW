using Core.Common;
using Items;
using UnityEngine;

namespace Core.Items
{
    [CreateAssetMenu(menuName = "Game/Items/Sword")]
    public sealed class SwordItem : EquippableItem
    {
        [field: SerializeField, Validation.Required] public AudioClip SwingSound { get; private set; }
        [field: SerializeField, Validation.Required] public AudioClip ImpactSound { get; private set; }
    }
}
